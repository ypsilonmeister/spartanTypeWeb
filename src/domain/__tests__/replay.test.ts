import { describe, expect, it } from 'vitest';
import standardJson from './fixtures/replay/synthetic-us-standard.json';
import splitJson from './fixtures/replay/synthetic-split-36.json';
import {
  applyLabels,
  parseReplayFixture,
  replaySession,
  summarizeReplay,
  type ConfusionMatrix,
} from '../replay';
import {
  A,
  buildFixture,
  hand,
  HAND_COUNTED,
  HAND_COUNTED_EXPECTED,
} from './replayCases';

const measure = (value: unknown) => {
  const fixture = parseReplayFixture(value);
  return summarizeReplay(fixture, replaySession(fixture));
};
const total = (matrix: ConfusionMatrix) =>
  Object.values(matrix).flatMap((row) => Object.values(row)).reduce((a, b) => a + b, 0);

describe('committed synthetic fixtures (regression guard, not real-world accuracy)', () => {
  it.each([standardJson, splitJson])('replays deterministically: $description', (json) => {
    const fixture = parseReplayFixture(json);
    expect(fixture.provenance).toBe('synthetic');
    expect(replaySession(fixture)).toEqual(replaySession(fixture));
  });

  it('us-standard metrics', () => {
    const m = measure(standardJson);
    expect(m.keystrokes).toBe(19);
    expect(m.app.judged).toBe(18);
    expect(m.app.accuracy).toBeCloseTo((10 / 18) * 100);
    expect(m.undeterminedRate).toMatchObject({ numerator: 1, denominator: 19 });
    expect(m.attributionAccuracy).toMatchObject({ numerator: 18, denominator: 18 });
    expect(m.sensitivity).toMatchObject({ numerator: 8, denominator: 8 });
    expect(m.falseRejectRate).toMatchObject({ numerator: 0, denominator: 11 });
    expect(m.labelMatrix).toEqual({
      LeftIndex: { LeftIndex: 5 },
      LeftMiddle: { LeftMiddle: 1, undetermined: 1 },
      LeftRing: { LeftRing: 3 },
      LeftPinky: { LeftPinky: 1 },
      RightIndex: { RightIndex: 3 },
      RightMiddle: { RightMiddle: 2 },
      RightRing: { RightRing: 2 },
      RightPinky: { RightPinky: 1 },
    });
    expect(m.expectedMatrix).toEqual({
      LeftIndex: { LeftIndex: 2, RightIndex: 1 },
      LeftMiddle: { LeftIndex: 2, LeftMiddle: 1, undetermined: 1 },
      LeftRing: { LeftRing: 1 },
      LeftPinky: { LeftRing: 2, LeftPinky: 1 },
      RightIndex: { LeftIndex: 1, RightIndex: 1 },
      RightMiddle: { RightIndex: 1, RightMiddle: 2 },
      RightRing: { RightRing: 1 },
      RightPinky: { RightRing: 1, RightPinky: 1 },
    });
  });

  it('split-36 metrics', () => {
    const m = measure(splitJson);
    expect(m.app).toMatchObject({ judged: 12 });
    expect(m.app.accuracy).toBeCloseTo((8 / 12) * 100);
    expect(m.sensitivity).toMatchObject({ numerator: 4, denominator: 4 });
    expect(m.falseRejectRate).toMatchObject({ numerator: 0, denominator: 8 });
    expect(m.expectedMatrix).toEqual({
      LeftIndex: { LeftIndex: 2, RightIndex: 1 },
      LeftMiddle: { LeftIndex: 1 },
      LeftRing: { LeftRing: 1 },
      LeftPinky: { LeftRing: 1, LeftPinky: 1 },
      RightIndex: { RightIndex: 2 },
      RightMiddle: { RightIndex: 1, RightMiddle: 1 },
      RightRing: { RightRing: 1 },
    });
  });
});

describe('summarizeReplay', () => {
  it.each(Object.keys(HAND_COUNTED) as (keyof typeof HAND_COUNTED)[])('hand-counted: %s', (name) => {
    const m = measure(HAND_COUNTED[name]);
    expect(m).toMatchObject(HAND_COUNTED_EXPECTED[name]);
    expect(total(m.labelMatrix)).toBe(m.keystrokes);
    expect(total(m.expectedMatrix)).toBe(m.keystrokes);
  });

  it('puts either-thumb keys in one row and keeps totals with wrong and undetermined strokes', () => {
    const space = { x: 6.875, y: 4.5 };
    const m = measure(
      buildFixture([
        { code: 'Space', label: 'RightThumb', hands: [hand('RightThumb', space.x, space.y)] },
        { code: 'Space', label: 'LeftIndex', hands: [hand('LeftIndex', space.x, space.y)] },
        { code: 'Space', label: 'LeftThumb' },
      ])
    );
    expect(m.expectedMatrix).toEqual({
      'LeftThumb|RightThumb': { RightThumb: 1, LeftIndex: 1, undetermined: 1 },
    });
    expect(total(m.labelMatrix)).toBe(3);
    expect(m.sensitivity).toMatchObject({ numerator: 1, denominator: 1 });
    expect(m.falseRejectRate).toMatchObject({ numerator: 0, denominator: 2 });
  });

  it('judges a tip inside the reach (about 1.17U unmeasured) and leaves one outside undetermined', () => {
    const m = measure(
      buildFixture([
        { code: 'KeyA', label: 'LeftPinky', hands: [hand('LeftPinky', A.x - 1.125, A.y)] },
        { code: 'KeyA', label: 'LeftPinky', hands: [hand('LeftPinky', A.x - 1.25, A.y)] },
      ])
    );
    expect(m.app.judged).toBe(1);
    expect(m.undeterminedRate).toMatchObject({ numerator: 1, denominator: 2 });
  });

  it('refuses unlabelled data', () => {
    const fixture = { ...HAND_COUNTED.keyNotInLayout, labels: null };
    expect(() => summarizeReplay(fixture, replaySession(fixture))).toThrow(/unlabelled/);
  });
});

describe('parseReplayFixture', () => {
  const valid = HAND_COUNTED.wrongFingerLostFrame;

  it.each(['stills', 'video'])('accepts frameSource %s', (frameSource) => {
    expect(parseReplayFixture({ ...valid, frameSource }).frameSource).toBe(frameSource);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['version', { version: 2 }, /version/],
    ['provenance', { provenance: undefined }, /provenance/],
    ['layout', { layout: { width: 1, height: 1 } }, /layout\.keys/],
    ['homography', { homography: [1, 2, 3] }, /homography/],
    ['frame size', { frameSize: {} }, /frameSize\.width/],
    ['frame source', { frameSource: 'camera' }, /frameSource/],
    ['frames', { frames: [{ timestamp: 0 }] }, /frames\[0\]\.hands/],
    ['keystrokes', { keystrokes: [{ timestamp: 0, key: 'a' }] }, /keystrokes\[0\]\.code/],
    ['finger name', { labels: ['LeftIndex', 'LeftFoot'] }, /labels\[1\]/],
    ['label count', { labels: ['LeftIndex'] }, /1 labels, 2 keystrokes/],
    ['missing labels', { labels: undefined }, /labels/],
  ])('names the bad field: %s', (_, patch, message) => {
    expect(() => parseReplayFixture({ ...valid, ...patch })).toThrow(message);
  });
});

describe('applyLabels', () => {
  const capture = { ...HAND_COUNTED.wrongFingerLostFrame, labels: null };
  const stroke = { code: 'KeyA', finger: 'LeftPinky' };

  it('attaches one finger per keystroke', () => {
    expect(applyLabels(capture, [stroke, stroke]).labels).toEqual(['LeftPinky', 'LeftPinky']);
  });

  it.each<[unknown, RegExp]>([
    [[stroke, { code: 'KeyS', finger: 'LeftRing' }], /index 1: plan KeyS, recorded KeyA/],
    [[stroke], /index 1: plan \(end\)/],
    [[stroke, stroke, stroke], /index 2: plan KeyA, recorded \(end\)/],
    [[stroke, { code: 'KeyA', finger: 'Pinky' }], /invalid finger at index 1/],
    [{}, /array/],
  ])('fails on a mismatching plan %#', (plan, message) => {
    expect(() => applyLabels(capture, plan)).toThrow(message);
  });
});

describe('layout key codes', () => {
  const withCode = (code?: unknown) => ({
    ...standardJson,
    layout: {
      ...standardJson.layout,
      keys: standardJson.layout.keys.map((key, i) => (i === 0 && code !== undefined ? { ...key, code } : key)),
    },
  });

  it('accepts a layout with or without codes', () => {
    expect(() => parseReplayFixture(withCode())).not.toThrow();
    expect(() => parseReplayFixture(withCode('Backquote'))).not.toThrow();
  });

  it.each([1, null, ''])('rejects the code %j', (code) => {
    expect(() => parseReplayFixture(withCode(code))).toThrow(/layout\.keys\[0\]\.code/);
  });
});
