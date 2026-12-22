import { describe, expect, it } from 'vitest';
import { judgeHomePosition, resolveHomeAnchors } from '../homePositionCheck';
import type { HomeAnchor, HomeSample } from '../homePositionCheck';
import { TypingSession } from '../typingSession';
import { parseKLE } from '../../utils/kleParser';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import type { Point } from '../../types/geometry';
import { BASE_VARIANT, simulateSession } from './simulation/landmarkSimulator';

const preset = (id: keyof typeof LAYOUT_PRESETS) =>
  parseKLE(LAYOUT_PRESETS[id].data, LAYOUT_PRESETS[id].isSplit);
const layout = preset('us-standard');
const anchors = resolveHomeAnchors(layout);

const id = (a: HomeAnchor) => `${a.hand}${a.finger}`;

/** ホームキーの上に指を置いたサンプル。shift は指ごと・回ごとのずれ (U)。 */
function samples(
  shift: (a: HomeAnchor, i: number) => Point = () => ({ x: 0, y: 0 }),
  targets = anchors
): HomeSample[] {
  return [0, 1, 2].map((i) =>
    Object.fromEntries(
      targets.map((a) => {
        const d = shift(a, i);
        return [id(a), { x: a.target.x + d.x, y: a.target.y + d.y }];
      })
    )
  );
}

const judge = (s: HomeSample[], a = anchors) => judgeHomePosition(s, a).status;

describe('judgeHomePosition', () => {
  it('reports aligned hands, including on a split layout', () => {
    expect(judge(samples())).toBe('aligned');
    const split = resolveHomeAnchors(preset('us-split'));
    expect(judge(samples(undefined, split), split)).toBe('aligned');
  });

  it.each([{ x: 1, y: 0 }, { x: 0, y: 1 }])('reports a 1U shift of %o', (d) => {
    expect(judgeHomePosition(samples(() => d), anchors)).toEqual({ status: 'shifted', offsetU: 1 });
  });

  it('reports one shifted hand', () => {
    expect(judge(samples((a) => ({ x: a.hand === 'Right' ? 1 : 0, y: 0 })))).toBe('shifted');
  });

  it('judges a diagonal offset by its length', () => {
    expect(judge(samples(() => ({ x: 0.6, y: 0.6 })))).toBe('shifted');
    expect(judge(samples(() => ({ x: 0.45, y: 0.45 })))).toBe('unverified');
  });

  it.each([
    [0.49, 'aligned'],
    [0.51, 'unverified'],
    [0.74, 'unverified'],
    [0.76, 'shifted'],
  ])('offset %sU is %s', (x, status) => {
    expect(judge(samples(() => ({ x, y: 0 })))).toBe(status);
  });

  it('does not judge moving or slowly drifting hands', () => {
    expect(judge(samples((_, i) => ({ x: i, y: 0 })))).toBe('unverified');
    // 1 回ごとは 0.3U 未満でも、通算で超えれば移動。
    expect(judge(samples((_, i) => ({ x: i * 0.2, y: 0 })))).toBe('unverified');
  });

  it('does not judge a non-home posture', () => {
    expect(judge(samples((a) => ({ x: 0, y: a.finger === 'Index' ? -1 : 0 })))).toBe('unverified');
  });

  it('needs both hands, home keys and three samples', () => {
    const oneHand = samples(undefined, anchors.filter((a) => a.hand === 'Left'));
    expect(judge(oneHand)).toBe('unverified');
    expect(judge(samples().slice(0, 2))).toBe('unverified');
    const numpad = resolveHomeAnchors(parseKLE([['7', '8', '9'], ['4', '5', '6']], false));
    expect(numpad).toHaveLength(0);
    expect(judge(samples(undefined, numpad), numpad)).toBe('unverified');
  });
});

describe('judgeHomePosition with the landmark simulator', () => {
  const run = (seed: number, shift?: Point) => {
    const sim = simulateSession(
      layout,
      [{ code: 'KeyF', finger: 'LeftIndex' }] as Parameters<typeof simulateSession>[1],
      { ...BASE_VARIANT, restSigmaU: 0.03, postCalibrationShiftPx: shift },
      { seed }
    );
    const session = new TypingSession(layout, sim.homography, sim.cameraSize);
    // 最初の打鍵より前の休止フレーム。
    const tips = sim.frames
      .slice(0, 3)
      .map(
        (f) =>
          session.mapHandsToTips(f.hands, sim.cameraSize.width, sim.cameraSize.height, sim.mirror)
            .mappedTips
      );
    return judge(tips);
  };
  const seeds = [1, 2, 3, 4, 5];

  it('never calls an unshifted baseline shifted', () => {
    for (const seed of seeds) expect(run(seed)).not.toBe('shifted');
  });

  it('detects a camera moved by 70 px (1U)', () => {
    for (const seed of seeds) expect(run(seed, { x: 70, y: 0 })).toBe('shifted');
  });
});
