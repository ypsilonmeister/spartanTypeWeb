/** 芯線距離・確信度・残差連動・接近量 (#28)。 */
import { describe, expect, it } from 'vitest';
import { analyzeKeystrokeAgainstTips, approachCandidates, distanceToKey, JUDGEMENT } from '../fingerAnalysis';
import { needsOtherHandInference, DEFAULT_OTHER_HAND_FALLBACK } from '../frameCrop';
import { matchHandsToPress } from '../handGeometry';
import { parseReplayFixture, replaySession, summarizeReplay } from '../replay';
import { TypingSession } from '../typingSession';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { HandData, SessionData } from '../../types/session';
import { A, buildFixture, hand, layoutWithDel } from './replayCases';

const layout = parseKLE(US_60_STANDARD_DATA);
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type Tips = Record<string, { x: number; y: number }>;

describe('distanceToKey', () => {
  const key = (w: number, h: number) => ({ x: 2, y: 3, w, h });

  it('equals the distance to the centre on a 1U key, inside and outside', () => {
    for (const [x, y] of [[2.5, 3.5], [2, 3], [4.2, 1.1]]) {
      expect(distanceToKey(key(1, 1), { x, y })).toBeCloseTo(Math.hypot(x - 2.5, y - 3.5));
    }
  });

  it.each([2.25, 2.75, 6.25])('stays small at both ends of a %sU wide key', (w) => {
    expect(distanceToKey(key(w, 1), { x: 2, y: 3.5 })).toBeCloseTo(0.5);
    expect(distanceToKey(key(w, 1), { x: 2 + w, y: 3.5 })).toBeCloseTo(0.5);
    expect(distanceToKey(key(w, 1), { x: 2 + w / 2, y: 3.5 })).toBe(0);
    expect(distanceToKey(key(w, 1), { x: 2 + w / 2, y: 5 })).toBeCloseTo(1.5);
  });

  it('uses a vertical segment for a tall key and a point for a key below 1U', () => {
    expect(distanceToKey(key(1, 2), { x: 2.5, y: 4 })).toBe(0);
    expect(distanceToKey(key(1, 2), { x: 2.5, y: 5 })).toBeCloseTo(0.5);
    expect(distanceToKey(key(0.5, 0.5), { x: 2.25, y: 4.25 })).toBeCloseTo(1);
  });
});

describe('confidence', () => {
  /** KeyA: 期待指 LeftPinky を dE、LeftRing を dU の距離に置く。 */
  const tips = (dE: number, dU: number): Tips => ({
    LeftPinky: { x: A.x - dE, y: A.y },
    LeftRing: { x: A.x + dU, y: A.y },
  });
  /** evidence がちょうど e になる dU。 */
  const otherAt = (e: number, dE = 0.2, residual = 0.15) =>
    Math.sqrt(dE ** 2 + 2 * (0.09 + residual ** 2) * e);
  const judge = (t: Tips, residualU?: number, approachTips?: Tips) =>
    analyzeKeystrokeAgainstTips(layout, 'KeyA', t, { residualU, approachTips })!;

  it('is unknown below evidence 1 and decided above without approach', () => {
    const below = judge(tips(0.2, otherAt(0.99)));
    expect(below).toMatchObject({ undeterminedReason: 'ambiguous', predictedFinger: 'LeftPinky' });
    expect(below.isCorrectFinger).toBeUndefined();
    const above = judge(tips(0.2, otherAt(1.01)));
    expect(above.isCorrectFinger).toBe(true);
    expect(above.confidence).toBeCloseTo(1 / (1 + Math.exp(-1.01)));
  });

  it('looks at the approach only below evidence 2', () => {
    // 別の指だけが大きく近づいた。
    const before = (t: Tips): Tips => ({ LeftPinky: t.LeftPinky, LeftRing: { x: A.x + 2, y: A.y } });
    const under = tips(0.2, otherAt(1.99));
    const over = tips(0.2, otherAt(2.01));
    // 1.99 - 2 (重み 2 × 接近量の差 1) で、確定していた判定が unknown に変わる。
    expect(judge(under, undefined, before(under)).undeterminedReason).toBe('ambiguous');
    const weak = tips(0.2, otherAt(0.5));
    expect(judge(weak, undefined, before(weak))).toMatchObject({
      isCorrectFinger: false,
      predictedFinger: 'LeftRing',
      distanceU: expect.closeTo(otherAt(0.5)),
    });
    expect(judge(over, undefined, before(over))).toEqual(judge(over));
    expect(approachCandidates(layout, 'KeyA', under)).toEqual({ expected: 'LeftPinky', other: 'LeftRing' });
    expect(approachCandidates(layout, 'KeyA', over)).toBeNull();
  });

  it('gives no advantage to a whole-hand translation, and ignores a missing finger', () => {
    const t = tips(0.4, 0.4);
    const shifted: Tips = {
      LeftPinky: { x: t.LeftPinky.x, y: A.y - 0.3 },
      LeftRing: { x: t.LeftRing.x, y: A.y - 0.3 },
    };
    expect(judge(t, undefined, shifted).undeterminedReason).toBe('ambiguous');
    expect(judge(t, undefined, { LeftRing: { x: A.x + 1.5, y: A.y } })).toEqual(judge(t));
  });

  it('loses confidence as the residual grows, and treats an unmeasured one as 0.15', () => {
    const t = tips(0.2, 0.9);
    expect(judge(t, 0.3).confidence!).toBeLessThan(judge(t, 0.05).confidence!);
    expect(judge(t)).toEqual(judge(t, JUDGEMENT.unmeasuredResidualU));
    expect(judge(t, 9)).toEqual(judge(t, JUDGEMENT.maxResidualU));
  });

  it('decides when only one side has a candidate', () => {
    expect(judge({ LeftPinky: { x: A.x + 0.9, y: A.y } })).toMatchObject({ isCorrectFinger: true, confidence: 1 });
    expect(judge({ LeftRing: { x: A.x + 0.9, y: A.y } })).toMatchObject({ isCorrectFinger: false, confidence: 1 });
  });

  it('treats both thumbs as expected on Space', () => {
    const space = { x: 6.875, y: 4.5 };
    expect(
      analyzeKeystrokeAgainstTips(layout, 'Space', { LeftThumb: space, RightThumb: space })
    ).toMatchObject({ isCorrectFinger: true });
  });

  it('keeps a key without a finger rule wrong, with no confidence', () => {
    const result = analyzeKeystrokeAgainstTips(layoutWithDel, 'Delete', { RightPinky: { x: 16.5, y: 0.5 } })!;
    expect(result.isCorrectFinger).toBe(false);
    expect(result).not.toHaveProperty('confidence');
  });

  it('keeps the other-hand fallback independent of confidence', () => {
    // 期待指が最近傍でキーの上なら、差が小さく unknown でも確定。
    const close = tips(0.4, 0.41);
    expect(judge(close).undeterminedReason).toBe('ambiguous');
    expect(needsOtherHandInference(layout, 'KeyA', close, DEFAULT_OTHER_HAND_FALLBACK)).toBe(false);
  });
});

/** 手首の x と左小指・左薬指の位置 (128px = 正規化 1、identity)。 */
function leftHand(pinkyX: number, ringX: number, y = A.y): HandData {
  const data = hand('LeftPinky', pinkyX, y);
  data.landmarks[16] = { x: ringX / 128, y: y / 128, z: 0 };
  return data;
}

describe('matchHandsToPress', () => {
  const at = (x: number): HandData => {
    const landmarks = Array.from({ length: 21 }, () => ({ x, y: 0.8, z: 0 }));
    return { landmarks, handedness: 'Left' };
  };

  it('keeps the side of the press hand after the wrist crosses the centre', () => {
    const q = at(0.52);
    expect(matchHandsToPress([q], [at(0.45), at(0.75)], 100, 100, false).get(q)).toBe('Left');
  });

  it('matches one-to-one, dropping a duplicate and a far hand', () => {
    const [near, duplicate, far] = [at(0.3), at(0.33), at(0.95)];
    const sides = matchHandsToPress([duplicate, near, far], [at(0.3), at(0.6)], 100, 100, false);
    expect([...sides]).toEqual([[near, 'Left']]);
  });
});

describe('TypingSession approach', () => {
  const make = (quality?: number) => {
    const session = new TypingSession(layout, IDENTITY, undefined, quality === undefined ? undefined : {
      version: 1, thresholdU: 0.5, maxResidualU: quality, rmsResidualU: quality,
      passed: true, manuallyAdjusted: false, anchors: [],
    });
    session.startSession();
    return session;
  };
  const press = [leftHand(A.x - 0.4, A.x + 0.4)];
  const before = [leftHand(A.x - 0.4, A.x + 0.4, A.y - 1)];
  const ringAbove = [{ ...press[0], landmarks: press[0].landmarks.map((p, i) => (i === 16 ? { ...p, y: (A.y - 1) / 128 } : p)) }];
  const record = (session: TypingSession, hands: HandData[], timestamp = 900, pressTimestamp = 1000) =>
    session.recordApproach({
      keystrokeIndex: 0, hands, timestamp, pressHands: press, pressTimestamp,
      canvasWidth: 128, canvasHeight: 128, mirror: false,
    });
  const run = (hands: HandData[] | null, timestamp?: number, pressTimestamp?: number) => {
    const session = make();
    session.recordKeystroke('a', 'KeyA', 1000);
    session.processFrame(press, 1000, 128, 128, false);
    if (hands) record(session, hands, timestamp, pressTimestamp);
    expect(session.getFrames()).toHaveLength(1);
    return (JSON.parse(session.exportSession()) as SessionData).keystrokes[0];
  };

  it('decides an ambiguous keystroke only with a matching earlier frame', () => {
    expect(run(null).undeterminedReason).toBe('ambiguous');
    expect(run(ringAbove)).toMatchObject({ isCorrectFinger: false, predictedFinger: 'LeftRing' });
    expect(run(before).undeterminedReason).toBe('ambiguous');
    expect(run(ringAbove, 900, 990).undeterminedReason).toBe('ambiguous');
    expect(run(ringAbove, 1000).undeterminedReason).toBe('ambiguous');
  });

  it('rejects a second record for the same keystroke', () => {
    const session = make();
    record(session, before);
    expect(() => record(session, before)).toThrow(/keystroke 0/);
  });

  it('applies the residual to the realtime verdict too', () => {
    const keystroke = { timestamp: 1000, key: 'a', code: 'KeyA' };
    const judge = (quality: number) => {
      const session = make(quality);
      session.processFrame([leftHand(A.x - 0.2, A.x + 0.75)], 1000, 128, 128, false);
      return session.analyzeKeystrokeRealtime(keystroke, session.getFrames()[0])!;
    };
    expect(judge(0).isCorrectFinger).toBe(true);
    expect(judge(0.5).undeterminedReason).toBe('ambiguous');
  });
});

describe('replay approach frames', () => {
  const press = [leftHand(A.x - 0.375, A.x + 0.375)];
  const base = buildFixture([{ code: 'KeyA', label: 'LeftPinky', hands: press }]);
  const approach = {
    keystrokeIndex: 0, timestamp: 900, pressTimestamp: 1000,
    hands: [leftHand(A.x - 0.375, A.x + 0.375, A.y)],
  };
  approach.hands[0].landmarks[20] = { x: (A.x - 0.375) / 128, y: (A.y - 1) / 128, z: 0 };

  it('reads fixtures with and without them', () => {
    const without = summarizeReplay(base, replaySession(parseReplayFixture(base)));
    expect(without.undeterminedReasons).toEqual({ outOfReach: 0, ambiguous: 1, other: 0 });
    const withApproach = parseReplayFixture({ ...base, approachFrames: [approach] });
    expect(replaySession(withApproach).keystrokes[0].isCorrectFinger).toBe(true);
  });

  it('counts a wrong finger judged correct', () => {
    const fixture = buildFixture([{ code: 'KeyA', label: 'LeftRing', hands: [hand('LeftPinky', A.x, A.y)] }]);
    expect(summarizeReplay(fixture, replaySession(fixture)).falseAcceptRate).toMatchObject({ rate: 1 });
  });

  it.each<[string, unknown, RegExp]>([
    ['index', [{ ...approach, keystrokeIndex: 1 }], /approachFrames\[0\]\.keystrokeIndex/],
    ['duplicate', [approach, approach], /approachFrames\[1\]\.keystrokeIndex must be unique/],
    ['press time', [{ ...approach, pressTimestamp: 999 }], /pressTimestamp/],
    ['order', [{ ...approach, timestamp: 1000 }], /approachFrames\[0\]\.timestamp/],
    ['hands', [{ ...approach, hands: [{}] }], /approachFrames\[0\]\.hands\[0\]\.handedness/],
  ])('names the bad field: %s', (_, approachFrames, message) => {
    expect(() => parseReplayFixture({ ...base, approachFrames })).toThrow(message);
  });

  it('validates the calibration quality', () => {
    expect(() => parseReplayFixture({ ...base, calibrationQuality: { version: 2 } })).toThrow(/calibrationQuality\.version/);
  });
});
