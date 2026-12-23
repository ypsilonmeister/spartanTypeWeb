import { describe, expect, it } from 'vitest';
import { dragToCanvas, findGrabbedPoint, grabRadiusFor } from '../calibrationDrag';

const canvas = { width: 1280, height: 720 };
const rect = { left: 100, top: 50, width: 640, height: 360 };
/** rect 上では (420, 230) に表示される点。 */
const point = { x: 640, y: 360 };

const grab = (dx: number, dy: number, type: string) =>
  findGrabbedPoint([point], { x: 420 + dx, y: 230 + dy }, rect, canvas, grabRadiusFor(type));

describe('grabRadiusFor', () => {
  it('uses the wider radius only for touch', () => {
    expect(grabRadiusFor('touch')).toBe(24);
    expect(grabRadiusFor('mouse')).toBe(16);
    expect(grabRadiusFor('pen')).toBe(16);
    expect(grabRadiusFor('')).toBe(16);
  });
});

describe('findGrabbedPoint', () => {
  it('measures the radius in CSS pixels', () => {
    expect(grab(23, 0, 'touch')).not.toBeNull();
    expect(grab(25, 0, 'touch')).toBeNull();
    expect(grab(0, 15, 'mouse')).not.toBeNull();
    expect(grab(0, 17, 'mouse')).toBeNull();
  });

  it('keeps a circle on screen when x and y are scaled differently', () => {
    // 4:3 の映像を 16:9 の枠に表示: x は 0.5 倍、y は 0.375 倍。
    const video = { width: 640, height: 480 };
    const box = { left: 0, top: 0, width: 320, height: 180 };
    const at = (dx: number, dy: number) =>
      findGrabbedPoint([{ x: 320, y: 240 }], { x: 160 + dx, y: 90 + dy }, box, video, 24);
    expect(at(23, 0)).not.toBeNull();
    expect(at(0, 23)).not.toBeNull();
    expect(at(25, 0)).toBeNull();
    expect(at(0, 25)).toBeNull();
  });

  it('picks the nearest point and reports its offset', () => {
    // 2 点目は CSS で (440, 230)。
    const hit = findGrabbedPoint([point, { x: 680, y: 360 }], { x: 433, y: 226 }, rect, canvas, 24);
    expect(hit).toEqual({ index: 1, offset: { x: 7, y: 4 } });
  });
});

describe('dragToCanvas', () => {
  it('applies the offset', () => {
    expect(dragToCanvas({ x: 440, y: 240 }, { x: 5, y: -10 }, rect, canvas)).toEqual({
      x: 690,
      y: 360,
    });
  });

  it('clamps to every edge', () => {
    const none = { x: 0, y: 0 };
    expect(dragToCanvas({ x: 0, y: 230 }, none, rect, canvas)).toEqual({ x: 0, y: 360 });
    expect(dragToCanvas({ x: 9999, y: 230 }, none, rect, canvas)).toEqual({ x: 1280, y: 360 });
    expect(dragToCanvas({ x: 420, y: 0 }, none, rect, canvas)).toEqual({ x: 640, y: 0 });
    expect(dragToCanvas({ x: 420, y: 9999 }, none, rect, canvas)).toEqual({ x: 640, y: 720 });
  });
});

describe('unmeasurable sizes', () => {
  it.each([
    [{ ...rect, width: 0 }, canvas],
    [{ ...rect, height: 0 }, canvas],
    [rect, { ...canvas, width: 0 }],
    [rect, { ...canvas, height: 0 }],
  ])('returns null for %o / %o', (r, c) => {
    expect(findGrabbedPoint([point], { x: 420, y: 230 }, r, c, 24)).toBeNull();
    expect(dragToCanvas({ x: 420, y: 230 }, { x: 0, y: 0 }, r, c)).toBeNull();
  });
});
