import type { Key, KeyboardLayout } from '../types/kle';
import type { Point } from '../types/geometry';
import { findKeysForCode, expectedFingerMap } from '../utils/keyMap';

/**
 * code に対応する物理キーをレイアウトから解決する。
 * code を持たないキー (カスタム配列) はラベルで照合し、
 * 同一ラベル (ShiftLeft vs ShiftRight など) は X 座標で左右を判別する。
 */
export function findTargetKey(layout: KeyboardLayout, code: string): Key | null {
  const candidates = findKeysForCode(layout.keys, code);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Resolve identical labels (like ShiftLeft vs ShiftRight) by X coordinate
  // Layout U coordinate: 0 is left, max is right.
  candidates.sort((a, b) => a.x - b.x);
  if (code.includes('Right')) {
    return candidates[candidates.length - 1]; // Rightmost key
  } else {
    return candidates[0]; // Leftmost key
  }
}

/**
 * 36キー級のコンパクトスプリット配列かどうかを判定するヒューリスティクス。
 */
function isCompactSplitLayout(layout: KeyboardLayout): boolean {
  return !!layout.isSplit && layout.keys.length <= 36 && layout.width <= 13;
}

/**
 * 期待指の判定。コンパクトスプリット配列の場合は列位置から指を推定し、
 * それ以外は標準タッチタイピングの expectedFingerMap を参照する。
 */
export function getExpectedFinger(
  layout: KeyboardLayout,
  code: string,
  targetKey: Key
): string | string[] {
  if (!isCompactSplitLayout(layout)) {
    return expectedFingerMap[code] || 'Unknown';
  }

  const centerX = targetKey.x + targetKey.w / 2;
  const centerY = targetKey.y + targetKey.h / 2;

  // 3x5+3 layouts place thumb keys below the three alpha rows.
  if (centerY >= 3) {
    return centerX < layout.width / 2 ? 'LeftThumb' : 'RightThumb';
  }

  // Count columns from the leftmost key of the same half, so the width of the
  // gap between the halves does not matter.
  const isLeftHalf = centerX < layout.width / 2;
  const halfStartX = Math.min(
    ...layout.keys
      .filter((k) => k.y + k.h / 2 < 3 && (k.x + k.w / 2 < layout.width / 2) === isLeftHalf)
      .map((k) => k.x + k.w / 2)
  );
  const col = Math.round(centerX - halfStartX);

  if (isLeftHalf) {
    return ['LeftPinky', 'LeftRing', 'LeftMiddle', 'LeftIndex', 'LeftIndex'][col] || 'LeftIndex';
  }

  return ['RightIndex', 'RightIndex', 'RightMiddle', 'RightRing', 'RightPinky'][col] || 'RightIndex';
}

/**
 * 指判定の定数。実データの正解ラベルがまだないので、合成データで選んだ暫定値 (#17, #28)。
 */
export const JUDGEMENT = {
  /** キー矩形を各辺これだけ内側に縮めたものが「芯」(辺の半分が上限)。 */
  coreInsetU: 0.5,
  /** 残差を除いた指先位置のばらつき (U)。 */
  baseSigmaU: 0.3,
  /** reach = min(maxReachU, reachBaseU + reachSigmas * sigma)。 */
  reachBaseU: 0.5,
  reachSigmas: 2,
  maxReachU: 1.5,
  /** |evidence| がこれ以上なら単一フレームで確定し、接近量は見ない。 */
  confidentEvidence: 2,
  /** 接近量を足したあと、|evidence| がこれ未満なら unknown。 */
  minEvidence: 1,
  approachWeight: 2,
  maxApproachU: 1,
  maxResidualU: 0.5,
  /** キャリブレーション品質がないときの残差 (「良好」とはみなさない)。 */
  unmeasuredResidualU: 0.15,
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * 点からキーの芯線までの距離 (U)。1U キーでは中心までの距離と同じで、
 * 幅広・縦長キーでは長手方向の端を押しても小さいままになる。
 */
export function distanceToKey(key: Pick<Key, 'x' | 'y' | 'w' | 'h'>, point: Point): number {
  const insetX = Math.min(JUDGEMENT.coreInsetU, key.w / 2);
  const insetY = Math.min(JUDGEMENT.coreInsetU, key.h / 2);
  const dx = Math.max(key.x + insetX - point.x, 0, point.x - (key.x + key.w - insetX));
  const dy = Math.max(key.y + insetY - point.y, 0, point.y - (key.y + key.h - insetY));
  return Math.hypot(dx, dy);
}

export type UndeterminedReason = 'out-of-reach' | 'ambiguous';

/** 1 キーストローク分の近接指解析結果。 */
export interface KeystrokeAnalysis {
  predictedFinger: string;
  expectedFinger: string | string[];
  isCorrectFinger?: boolean;
  /** 常に predictedFinger のキーまでの距離。 */
  distanceU: number;
  /** 勝った側の確からしさ (0.5..1)。 */
  confidence?: number;
  undeterminedReason?: UndeterminedReason;
}

export interface JudgementOptions {
  /** キャリブレーションの rmsResidualU。省略時は未計測。 */
  residualU?: number;
  /** 打鍵の約 100ms 前の指先。曖昧な打鍵でだけ使う。 */
  approachTips?: Record<string, Point>;
}

interface Nearest {
  finger: string;
  distance: number;
}

/** 単一フレームだけで分かること。判定本体と approachCandidates が共有する。 */
function evaluateSingleFrame(
  layout: KeyboardLayout,
  code: string,
  tips: Record<string, Point>,
  residualU: number | undefined
) {
  const targetKey = findTargetKey(layout, code);
  if (!targetKey) return null;

  const expectedFinger = getExpectedFinger(layout, code, targetKey);
  const expectedNames = [expectedFinger].flat();

  // 同距離は挿入順で先の指。
  const nearest: Nearest = { finger: '', distance: Infinity };
  const expected: Nearest = { finger: '', distance: Infinity };
  const other: Nearest = { finger: '', distance: Infinity };
  for (const [finger, tip] of Object.entries(tips)) {
    const distance = distanceToKey(targetKey, tip);
    for (const slot of [nearest, expectedNames.includes(finger) ? expected : other]) {
      if (distance < slot.distance) {
        slot.finger = finger;
        slot.distance = distance;
      }
    }
  }

  const residual = clamp(
    residualU !== undefined && Number.isFinite(residualU) ? residualU : JUDGEMENT.unmeasuredResidualU,
    0,
    JUDGEMENT.maxResidualU
  );
  const variance = JUDGEMENT.baseSigmaU ** 2 + residual ** 2;
  const reach = Math.min(
    JUDGEMENT.maxReachU,
    JUDGEMENT.reachBaseU + JUDGEMENT.reachSigmas * Math.sqrt(variance)
  );
  const outOfReach = !(nearest.distance <= reach);
  // 正なら期待指、負なら別の指。片側に候補がなければ無限大になる。
  const evidence = outOfReach ? 0 : (other.distance ** 2 - expected.distance ** 2) / (2 * variance);

  return { targetKey, expectedFinger, nearest, expected, other, outOfReach, evidence };
}

/**
 * 接近量がないと確定できない打鍵なら、比べる 2 本の指を返す。それ以外は null。
 */
export function approachCandidates(
  layout: KeyboardLayout,
  code: string,
  tips: Record<string, Point>,
  residualU?: number
): { expected: string; other: string } | null {
  const frame = evaluateSingleFrame(layout, code, tips, residualU);
  if (!frame || frame.outOfReach || frame.expectedFinger === 'Unknown') return null;
  if (Math.abs(frame.evidence) >= JUDGEMENT.confidentEvidence) return null;
  return { expected: frame.expected.finger, other: frame.other.finger };
}

/**
 * 1 キーストローク分の指判定。targetKey がレイアウトに存在しなければ null を返す。
 *
 * 期待指の最近傍とそれ以外の最近傍をキーの芯線までの距離で比べ、差から確信度を出す。
 * 差が小さい打鍵は接近量 (approachTips からの近づき方) を足し、それでも小さければ
 * unknown にする。指が reach より遠ければ unknown。unknown のときの predictedFinger は
 * 単純な最近傍指で、参考値。
 */
export function analyzeKeystrokeAgainstTips(
  layout: KeyboardLayout,
  code: string,
  mappedTips: Record<string, Point>,
  options: JudgementOptions = {}
): KeystrokeAnalysis | null {
  const frame = evaluateSingleFrame(layout, code, mappedTips, options.residualU);
  if (!frame) return null;
  const { targetKey, expectedFinger, nearest, expected, other } = frame;
  const fallback = {
    predictedFinger: nearest.finger || 'Unknown',
    expectedFinger,
    distanceU: nearest.distance,
  };

  if (frame.outOfReach) return { ...fallback, undeterminedReason: 'out-of-reach' };
  // 期待指の規則がないキー。
  if (expectedFinger === 'Unknown') return { ...fallback, isCorrectFinger: false };

  let { evidence } = frame;
  if (Math.abs(evidence) < JUDGEMENT.confidentEvidence) {
    const before = options.approachTips;
    const expectedBefore = before?.[expected.finger];
    const otherBefore = before?.[other.finger];
    if (expectedBefore && otherBefore) {
      const approach = (tipBefore: Point, distance: number) =>
        clamp(distanceToKey(targetKey, tipBefore) - distance, -JUDGEMENT.maxApproachU, JUDGEMENT.maxApproachU);
      evidence += JUDGEMENT.approachWeight *
        (approach(expectedBefore, expected.distance) - approach(otherBefore, other.distance));
    }
    if (Math.abs(evidence) < JUDGEMENT.minEvidence) {
      return { ...fallback, confidence: confidenceOf(evidence), undeterminedReason: 'ambiguous' };
    }
  }

  const winner = evidence > 0 ? expected : other;
  return {
    predictedFinger: winner.finger,
    expectedFinger,
    isCorrectFinger: evidence > 0,
    distanceU: winner.distance,
    confidence: confidenceOf(evidence),
  };
}

function confidenceOf(evidence: number): number {
  return 1 / (1 + Math.exp(-Math.abs(evidence)));
}
