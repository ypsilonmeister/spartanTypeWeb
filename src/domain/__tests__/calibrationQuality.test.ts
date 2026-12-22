import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import { parseKLE } from '../../utils/kleParser';
import {
  HOME_ANCHORS,
  buildStepAnchors,
  resolveAnchors,
} from '../../utils/calibrationAnchors';
import type { ResolvedAnchor } from '../../utils/calibrationAnchors';
import { applyHomography } from '../../utils/homography';
import { MAX_RESIDUAL_U, assessCalibration } from '../calibrationQuality';
import { computeCalibrationHomography } from '../calibrationHomography';
import { applyCalibrationHomography } from '../handGeometry';
import type { CapturedPoint } from '../../types/calibrationFlow';
import type { Point } from '../../types/geometry';
import type { Key, KeyboardLayout } from '../../types/kle';

/** 40px/U、3°回転、軽い台形歪みの合成カメラ (layout → camera)。 */
const PX = 40;
const cos = Math.cos((3 * Math.PI) / 180) * PX;
const sin = Math.sin((3 * Math.PI) / 180) * PX;
const CAMERA = [cos, -sin, 100, sin, cos, 100, 0.002, 0.012, 1];
const project = (p: Point) => applyHomography(CAMERA, p);

const layoutOf = (id: 'us-split' | 'split-36' | 'us-standard') =>
  parseKLE(LAYOUT_PRESETS[id].data, LAYOUT_PRESETS[id].isSplit);

const anchorsOf = (layout: KeyboardLayout) => [
  ...resolveAnchors(layout, HOME_ANCHORS),
  ...buildStepAnchors(layout),
];

const capture = (anchors: ResolvedAnchor[], noise: () => number = () => 0): CapturedPoint[] =>
  anchors.map((anchor) => {
    const p = project(anchor.target!);
    return { anchor, camera: { x: p.x + noise(), y: p.y + noise() }, spreadU: 0, sampleCount: 10 };
  });

describe('assessCalibration', () => {
  it.each(['us-standard', 'us-split', 'split-36'] as const)('is ~0 for an exact projection (%s)', (id) => {
    const layout = layoutOf(id);
    const points = capture(anchorsOf(layout));
    const h = computeCalibrationHomography(points, !!layout.isSplit)!;
    const { quality } = assessCalibration(h, points)!;
    expect(quality.maxResidualU).toBeLessThan(1e-6);
    expect(quality.passed).toBe(true);
    expect(quality.manuallyAdjusted).toBe(false);
    expect(quality.anchors).toHaveLength(points.length);
  });

  it('flags a displaced anchor and reports manual adjustment', () => {
    const layout = layoutOf('us-split');
    const points = capture(anchorsOf(layout));
    const i = points.findIndex((p) => p.anchor.display === '4');
    points[i] = { ...points[i], camera: { x: points[i].camera.x + 40, y: points[i].camera.y }, adjusted: true };
    const { quality, worst } = assessCalibration(computeCalibrationHomography(points, true)!, points)!;
    expect(quality.maxResidualU).toBeGreaterThan(MAX_RESIDUAL_U);
    expect(quality.passed).toBe(false);
    expect(quality.manuallyAdjusted).toBe(true);
    expect(worst.anchor.display).toBe('4');
    // 右手の行列には影響しない
    for (const a of quality.anchors.filter((x) => x.hand === 'Right')) {
      expect(a.residualU).toBeLessThan(1e-6);
    }
  });

  it('has no solution with too few points', () => {
    expect(computeCalibrationHomography(capture(anchorsOf(layoutOf('us-standard'))).slice(0, 3), false)).toBeNull();
  });
});

describe('noise regression (3px, seeded)', () => {
  const gaussian = (seed: number) => {
    let s = seed;
    const uniform = () => {
      s = (s * 48271) % 2147483647;
      return s / 2147483647;
    };
    return () => 3 * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  };

  const p95 = (layout: KeyboardLayout, anchors: ResolvedAnchor[], keys: Key[]) => {
    const noise = gaussian(12345);
    const errors: number[] = [];
    for (let trial = 0; trial < 1000; trial++) {
      const h = computeCalibrationHomography(capture(anchors, noise), !!layout.isSplit);
      if (!h) continue;
      const middle = layout.width / 2;
      for (const k of keys) {
        const truth = { x: k.x + k.w / 2, y: k.y + k.h / 2 };
        const mapped = applyCalibrationHomography(h, project(truth), truth.x < middle ? 'Left' : 'Right');
        errors.push(Math.hypot(mapped.x - truth.x, mapped.y - truth.y));
      }
    }
    errors.sort((a, b) => a - b);
    return errors[Math.floor(errors.length * 0.95)];
  };

  const previousAnchors = (layout: KeyboardLayout) => [
    ...resolveAnchors(layout, HOME_ANCHORS),
    ...buildStepAnchors(layout).filter((a) => a.finger === 'Pinky'),
  ];

  it.each([
    ['us-split', 'number row'],
    ['us-split', 'thumb row'],
    ['split-36', 'thumb row'],
  ] as const)('at least halves the p95 error on %s %s', (id, row) => {
    const layout = layoutOf(id);
    const rowKeys = layout.keys.filter((k) =>
      row === 'number row' ? k.y === 0 : k.y + k.h > layout.height - 0.5
    );
    const before = p95(layout, previousAnchors(layout), rowKeys);
    const after = p95(layout, anchorsOf(layout), rowKeys);
    expect(after).toBeLessThan(before / 2);
  });
});
