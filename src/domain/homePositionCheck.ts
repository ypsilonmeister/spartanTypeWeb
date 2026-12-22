import { HOME_ANCHORS, resolveAnchors } from '../utils/calibrationAnchors';
import type { ResolvedAnchor } from '../utils/calibrationAnchors';
import type { Point } from '../types/geometry';
import type { KeyboardLayout } from '../types/kle';
import type { HandSide } from '../types/session';

// しきい値は暫定値 (単位は U)。0.5U は隣り合うキーの中間。
export const HOME_CHECK_SAMPLES = 3;
export const HOME_MIN_FINGERS = 3;
export const HOME_MAX_MOVEMENT_U = 0.3;
export const HOME_MAX_POSTURE_U = 0.5;
export const HOME_ALIGNED_MAX_U = 0.5;
export const HOME_SHIFTED_MIN_U = 0.75;

export type HomeCheckResult =
  | { status: 'aligned' }
  | { status: 'shifted'; offsetU: number }
  | { status: 'unverified' };

/** `TypingSession.mapHandsToTips` の mappedTips。キーは `LeftIndex` など。 */
export type HomeSample = Record<string, Point>;

export type HomeAnchor = ResolvedAnchor & { target: Point };

const SIDES: HandSide[] = ['Left', 'Right'];
const UNVERIFIED: HomeCheckResult = { status: 'unverified' };

export function resolveHomeAnchors(layout: KeyboardLayout): HomeAnchor[] {
  return resolveAnchors(layout, HOME_ANCHORS).filter((a): a is HomeAnchor => a.target !== null);
}

export function isValidHomeSample(sample: HomeSample, anchors: HomeAnchor[]): boolean {
  return SIDES.every((side) => {
    const hand = anchors.filter((a) => a.hand === side);
    return hand.length >= HOME_MIN_FINGERS && hand.every((a) => !!sample[`${a.hand}${a.finger}`]);
  });
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const medianPoint = (points: Point[]): Point => ({
  x: median(points.map((p) => p.x)),
  y: median(points.map((p) => p.y)),
});

/**
 * 直近の有効サンプルから、指先がホーム段に写像されているかを判定する。
 * 各指は「自分の」ホームキーと比べる (最寄りキー距離では 1 キーぶんのずれを見逃す)。
 */
export function judgeHomePosition(samples: HomeSample[], anchors: HomeAnchor[]): HomeCheckResult {
  const recent = samples
    .filter((s) => isValidHomeSample(s, anchors))
    .slice(-HOME_CHECK_SAMPLES);
  if (recent.length < HOME_CHECK_SAMPLES) return UNVERIFIED;

  const offsets: number[] = [];
  for (const side of SIDES) {
    const displacements: Point[] = [];
    for (const anchor of anchors.filter((a) => a.hand === side)) {
      const tips = recent.map((s) => s[`${anchor.hand}${anchor.finger}`]);
      // 隣同士だけでなく全ての組を比べ、ゆっくりした移動も捕まえる。
      const moved = tips.some((a) =>
        tips.some((b) => Math.hypot(a.x - b.x, a.y - b.y) > HOME_MAX_MOVEMENT_U)
      );
      if (moved) return UNVERIFIED;
      displacements.push(
        medianPoint(tips.map((p) => ({ x: p.x - anchor.target.x, y: p.y - anchor.target.y })))
      );
    }
    const offset = medianPoint(displacements);
    const offPosture = displacements.some(
      (d) => Math.hypot(d.x - offset.x, d.y - offset.y) > HOME_MAX_POSTURE_U
    );
    if (offPosture) return UNVERIFIED;
    offsets.push(Math.hypot(offset.x, offset.y));
  }

  const largest = Math.max(...offsets);
  if (largest <= HOME_ALIGNED_MAX_U) return { status: 'aligned' };
  if (largest > HOME_SHIFTED_MIN_U) return { status: 'shifted', offsetU: largest };
  return UNVERIFIED;
}
