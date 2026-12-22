import { describe, expect, it } from 'vitest';
import { computeCalibrationHomography } from '../calibrationHomography';
import { applyCalibrationHomography, isSplitHomography } from '../handGeometry';
import type { CapturedPoint } from '../../types/calibrationFlow';

const CORNERS = [[0, 0], [4, 0], [0, 3], [4, 3]];

/** Camera pixel = layout unit * scale, with a different scale per hand. */
const points = (hand: 'Left' | 'Right', scale: number, n = 4): CapturedPoint[] =>
  CORNERS.slice(0, n).map(([x, y]) => ({
    anchor: { searchLabel: 'a', hand, finger: 'Pinky', display: 'A', target: { x, y } },
    camera: { x: x * scale, y: y * scale },
    spreadU: 0,
    sampleCount: 1,
  }));

describe('computeCalibrationHomography', () => {
  it('solves separate left and right matrices for split layouts', () => {
    const h = computeCalibrationHomography([...points('Left', 50), ...points('Right', 80)], true)!;
    expect(isSplitHomography(h)).toBe(true);
    for (const [side, scale] of [['Left', 50], ['Right', 80]] as const) {
      const mapped = applyCalibrationHomography(h, { x: 2 * scale, y: scale }, side);
      expect(mapped.x).toBeCloseTo(2);
      expect(mapped.y).toBeCloseTo(1);
    }
  });

  it.each(['Left', 'Right'] as const)('returns null with fewer than 4 points on the %s side', (short) => {
    const captured = [
      ...points('Left', 50, short === 'Left' ? 3 : 4),
      ...points('Right', 80, short === 'Right' ? 3 : 4),
    ];
    expect(computeCalibrationHomography(captured, true)).toBeNull();
  });

  it('uses all points for one matrix when not split, ignoring unresolved anchors', () => {
    const all = [...points('Left', 50, 2), ...points('Left', 50).slice(2)];
    expect(computeCalibrationHomography(all, false)).toHaveLength(9);
    const unresolved = all.map((c, i) => (i === 0 ? { ...c, anchor: { ...c.anchor, target: null } } : c));
    expect(computeCalibrationHomography(unresolved, false)).toBeNull();
  });
});
