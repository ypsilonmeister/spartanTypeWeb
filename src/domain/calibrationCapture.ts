/**
 * キャリブレーションの時間指定キャプチャ (複数フレームの中央値 + ばらつき検査) の純粋ロジック。
 * React / DOM には依存しない。時刻は呼び出し側が経過 ms として渡す。
 */
import type { AnchorSpec } from '../utils/calibrationAnchors';
import type { Point } from '../types/geometry';

export const COUNTDOWN_SECONDS = 3;
export const SAMPLING_MS = 1000;
export const MAX_SAMPLING_MS = 2000;
export const MIN_VALID_FRAMES = 10;
/** 指先の p90 ばらつきの許容値 (キー 1U 単位)。 */
export const MAX_SPREAD_U = 0.2;

/** 1 映像フレーム分の指先位置。添字はステップのアンカー順。検出できなければ null。 */
export type CaptureSample = (Point | null)[];

export type SamplingDecision =
  | { type: 'continue' }
  | { type: 'accept'; validSamples: Point[][] }
  | { type: 'missing'; anchorIndices: number[] }
  | { type: 'too-few' };

export function evaluateSampling(
  samples: CaptureSample[],
  anchorCount: number,
  elapsedMs: number
): SamplingDecision {
  const validSamples = samples.filter((s): s is Point[] => s.every((p) => p !== null));

  if (elapsedMs >= SAMPLING_MS && validSamples.length >= MIN_VALID_FRAMES) {
    return { type: 'accept', validSamples };
  }
  if (elapsedMs < MAX_SAMPLING_MS) return { type: 'continue' };

  // フレーム自体は届いていたのに揃わなかった場合は、欠けた指を知らせる。
  const fingersWereMissing =
    samples.length > 0 && (samples.length >= MIN_VALID_FRAMES || validSamples.length === 0);
  if (!fingersWereMissing) return { type: 'too-few' };

  const anchorIndices: number[] = [];
  for (let i = 0; i < anchorCount; i++) {
    if (samples.some((s) => s[i] === null)) anchorIndices.push(i);
  }
  return { type: 'missing', anchorIndices };
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 軸ごとの中央値と、そこからの距離の p90 (nearest-rank)。 */
export function summarizeSamples(points: Point[]): { camera: Point; spreadPx: number } {
  const camera = {
    x: median(points.map((p) => p.x)),
    y: median(points.map((p) => p.y)),
  };
  const distances = points
    .map((p) => Math.hypot(p.x - camera.x, p.y - camera.y))
    .sort((a, b) => a - b);
  return { camera, spreadPx: distances[Math.ceil(distances.length * 0.9) - 1] };
}

type AnchorPoint = { anchor: AnchorSpec & { target: Point | null }; camera: Point };

const NEIGHBOUR_PAIRS = [
  ['a', 's'],
  ['s', 'd'],
  ['d', 'f'],
  ['j', 'k'],
  ['k', 'l'],
  ['l', ';'],
];

function pxPerUOfPair(a: AnchorPoint, b: AnchorPoint): number | null {
  if (!a.anchor.target || !b.anchor.target) return null;
  const layout = Math.hypot(a.anchor.target.x - b.anchor.target.x, a.anchor.target.y - b.anchor.target.y);
  const camera = Math.hypot(a.camera.x - b.camera.x, a.camera.y - b.camera.y);
  const ratio = camera / layout;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

/**
 * カメラ画素 / キー 1U を、同じ手の隣り合うホームアンカーから推定する。
 * 左右の手の間は分割キーボードの隙間で歪むので使わない。
 * 隣接ペアが無いカスタム配列では同じ手の全ペアで代用し、それも無ければ null。
 */
export function estimatePxPerU(points: AnchorPoint[]): number | null {
  const byLabel = new Map(points.map((p) => [p.anchor.searchLabel, p]));
  let ratios = NEIGHBOUR_PAIRS.map(([l, r]) => {
    const a = byLabel.get(l);
    const b = byLabel.get(r);
    return a && b ? pxPerUOfPair(a, b) : null;
  }).filter((v): v is number => v !== null);

  if (ratios.length === 0) {
    ratios = points
      .flatMap((a, i) =>
        points
          .slice(i + 1)
          .filter((b) => b.anchor.hand === a.anchor.hand)
          .map((b) => pxPerUOfPair(a, b))
      )
      .filter((v): v is number => v !== null);
  }

  return ratios.length > 0 ? median(ratios) : null;
}
