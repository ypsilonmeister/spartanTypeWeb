/** Pins current behaviour at the judgement boundaries; it does not claim the behaviour is ideal. */
import { describe, expect, it } from 'vitest';
import { analyzeKeystrokeAgainstTips } from '../fingerAnalysis';
import { TypingSession } from '../typingSession';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { SessionData } from '../../types/session';
import { A, hand } from './replayCases';

const layout = parseKLE(US_60_STANDARD_DATA);
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

describe('analyzeKeystrokeAgainstTips boundaries', () => {
  const at = (dx: number, residualU?: number) =>
    analyzeKeystrokeAgainstTips(layout, 'KeyA', { LeftPinky: { x: A.x + dx, y: A.y } }, { residualU })!;

  it('caps the reach at 1.5U however large the residual is', () => {
    expect(at(1.5, 0.5)).toMatchObject({ distanceU: 1.5, isCorrectFinger: true });
    expect(at(1.5001, 5).isCorrectFinger).toBeUndefined();
  });

  it('shortens the reach for an unmeasured residual (0.15U)', () => {
    const reach = 0.5 + 2 * Math.hypot(0.3, 0.15);
    expect(at(reach - 1e-6).isCorrectFinger).toBe(true);
    expect(at(reach + 1e-6)).toMatchObject({ undeterminedReason: 'out-of-reach' });
    expect(at(reach + 1e-6).confidence).toBeUndefined();
  });

  it('gives equidistant fingers to the first in insertion order', () => {
    const left = { x: A.x - 0.5, y: A.y };
    const right = { x: A.x + 0.5, y: A.y };
    const predicted = (tips: Record<string, { x: number; y: number }>) =>
      analyzeKeystrokeAgainstTips(layout, 'KeyA', tips)!.predictedFinger;
    expect(predicted({ LeftRing: left, LeftPinky: right })).toBe('LeftRing');
    expect(predicted({ LeftPinky: right, LeftRing: left })).toBe('LeftPinky');
  });

  it('leaves an array expectation undetermined with no tips', () => {
    expect(analyzeKeystrokeAgainstTips(layout, 'Space', {})).toEqual({
      predictedFinger: 'Unknown',
      expectedFinger: ['LeftThumb', 'RightThumb'],
      distanceU: Infinity,
      undeterminedReason: 'out-of-reach',
    });
  });
});

describe('exportSession frame matching', () => {
  const exportOne = (frames: [number, number][], code = 'KeyA', hands = true) => {
    const session = new TypingSession(layout, IDENTITY);
    session.startSession();
    // Frame = [timestamp, x offset of the left pinky from the A key]; 128px keeps values exact.
    for (const [timestamp, dx] of frames) {
      session.processFrame(hands ? [hand('LeftPinky', A.x + dx, A.y)] : [], timestamp, 128, 128, false);
    }
    session.recordKeystroke('a', code, 1000);
    return (JSON.parse(session.exportSession()) as SessionData).keystrokes[0];
  };

  it.each([1500, 500])('matches a frame 500ms away (at %i)', (timestamp) => {
    expect(exportOne([[timestamp, 0]]).isCorrectFinger).toBe(true);
  });

  it.each([1501, 499])('does not match a frame 501ms away (at %i)', (timestamp) => {
    expect(exportOne([[timestamp, 0]])).toEqual({ timestamp: 1000, key: 'a', code: 'KeyA' });
  });

  it('picks the earlier of two equidistant frames, whatever the recording order', () => {
    expect(exportOne([[1100, 0.5], [900, 0.25]]).distanceU).toBe(0.25);
  });

  it('finds the nearest frame in unsorted input', () => {
    expect(exportOne([[1400, 1], [990, 0.25], [600, 0.5]]).distanceU).toBe(0.25);
  });

  it('adds no analysis for a key missing from the layout', () => {
    expect(exportOne([[1000, 0]], 'F13')).toEqual({ timestamp: 1000, key: 'a', code: 'F13' });
  });

  it('writes an infinite distance as null', () => {
    expect(exportOne([[1000, 0]], 'KeyA', false)).toMatchObject({
      predictedFinger: 'Unknown',
      distanceU: null,
    });
  });
});
