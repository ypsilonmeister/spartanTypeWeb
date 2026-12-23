import type { Point } from '../types/geometry';

/** つかめる半径 (CSS px)。CSS px は DPR を吸収済みなので devicePixelRatio は掛けない。 */
export const GRAB_RADIUS_CSS_PX = { touch: 24, fine: 16 } as const;

export function grabRadiusFor(pointerType: string): number {
  return pointerType === 'touch' ? GRAB_RADIUS_CSS_PX.touch : GRAB_RADIUS_CSS_PX.fine;
}

/** getBoundingClientRect() のうち使う分。 */
export interface DisplayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

const isMeasurable = (rect: DisplayRect, canvas: CanvasSize) =>
  rect.width > 0 && rect.height > 0 && canvas.width > 0 && canvas.height > 0;

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/**
 * pointer (ビューポート CSS 座標) から半径内で最も近い点を返す。
 * points は canvas 座標。offset は「点 − pointer」(CSS px)。
 */
export function findGrabbedPoint(
  points: readonly Point[],
  pointer: Point,
  rect: DisplayRect,
  canvasSize: CanvasSize,
  radius: number
): { index: number; offset: Point } | null {
  if (!isMeasurable(rect, canvasSize)) return null;

  let grabbed: { index: number; offset: Point } | null = null;
  let minDistance = radius;
  points.forEach((point, index) => {
    const offset = {
      x: rect.left + (point.x * rect.width) / canvasSize.width - pointer.x,
      y: rect.top + (point.y * rect.height) / canvasSize.height - pointer.y,
    };
    const distance = Math.hypot(offset.x, offset.y);
    if (distance <= minDistance) {
      minDistance = distance;
      grabbed = { index, offset };
    }
  });
  return grabbed;
}

/** pointer (ビューポート CSS 座標) に offset を足し、canvas 内に収めた canvas 座標を返す。 */
export function dragToCanvas(
  pointer: Point,
  offset: Point,
  rect: DisplayRect,
  canvasSize: CanvasSize
): Point | null {
  if (!isMeasurable(rect, canvasSize)) return null;

  const x = ((pointer.x + offset.x - rect.left) * canvasSize.width) / rect.width;
  const y = ((pointer.y + offset.y - rect.top) * canvasSize.height) / rect.height;
  return { x: clamp(x, canvasSize.width), y: clamp(y, canvasSize.height) };
}
