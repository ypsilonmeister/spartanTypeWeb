import { describe, expect, it } from 'vitest';
import {
  MAX_SPREAD_U,
  estimatePxPerU,
  evaluateSampling,
  summarizeSamples,
} from '../calibrationCapture';
import type { CaptureSample } from '../calibrationCapture';
import { HOME_ANCHORS } from '../../utils/calibrationAnchors';

const frames = (n: number, sample: CaptureSample = [{ x: 1, y: 1 }]) =>
  Array.from({ length: n }, () => sample);

describe('evaluateSampling', () => {
  it('needs both 1 s and 10 valid frames', () => {
    expect(evaluateSampling(frames(30), 1, 999).type).toBe('continue');
    expect(evaluateSampling(frames(10), 1, 1000).type).toBe('accept');
    expect(evaluateSampling(frames(9), 1, 1000).type).toBe('continue');
    expect(evaluateSampling(frames(10), 1, 1500).type).toBe('accept');
  });

  it('rejects for too few frames at 2 s', () => {
    expect(evaluateSampling(frames(9), 1, 2000).type).toBe('too-few');
    expect(evaluateSampling([], 1, 2000).type).toBe('too-few');
  });

  it('reports the missing anchors at 2 s', () => {
    const sample: CaptureSample = [{ x: 1, y: 1 }, null];
    expect(evaluateSampling(frames(20, sample), 2, 2000)).toEqual({
      type: 'missing',
      anchorIndices: [1],
    });
  });
});

describe('summarizeSamples', () => {
  it('takes the per-axis median and ignores a few outliers', () => {
    const points = [...Array.from({ length: 19 }, () => ({ x: 100, y: 50 })), { x: 900, y: 900 }];
    expect(summarizeSamples(points)).toEqual({ camera: { x: 100, y: 50 }, spreadPx: 0 });
  });

  it('classifies the same pixel jitter by px/U', () => {
    const points = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? 108 : 92, y: 0 }));
    const { spreadPx } = summarizeSamples(points);
    expect(spreadPx / 41).toBeLessThan(MAX_SPREAD_U);
    expect(spreadPx / 39).toBeGreaterThan(MAX_SPREAD_U);
  });
});

describe('estimatePxPerU', () => {
  const home = HOME_ANCHORS.map((a, i) => ({
    anchor: { ...a, target: { x: i < 4 ? i : i + 4, y: 0 } },
    camera: { x: (i < 4 ? i : i + 4) * 40, y: 0 },
  }));

  it('uses same-hand neighbours', () => {
    expect(estimatePxPerU(home)).toBeCloseTo(40);
  });

  it('returns null instead of 0 / NaN for collapsed or missing data', () => {
    expect(estimatePxPerU(home.map((p) => ({ ...p, camera: { x: 0, y: 0 } })))).toBeNull();
    expect(estimatePxPerU(home.map((p) => ({ ...p, anchor: { ...p.anchor, target: null } })))).toBeNull();
  });
});
