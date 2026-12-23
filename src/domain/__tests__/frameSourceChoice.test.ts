import { describe, expect, it } from 'vitest';
import { chooseFrameSource, countUncoveredKeystrokes } from '../frameSourceChoice';
import type { KeystrokeStills } from '../../types/session';

const keys = (count: number, gapMs = 200) =>
  Array.from({ length: count }, (_, i) => ({ timestamp: 1000 + i * gapMs }));

/** One still 30 ms after each listed keystroke. */
const stillsFor = (
  keystrokes: { timestamp: number }[],
  indices = keystrokes.map((_, i) => i),
  lagMs = 30
): KeystrokeStills => ({
  width: 960,
  height: 540,
  items: indices.map((index) => ({
    timestampMs: keystrokes[index].timestamp + lagMs,
    keystrokeIndices: [index],
    image: new Blob(),
  })),
  stats: { skipped: 0, failed: 0, timeoutCaptures: 0 },
});

const without = (count: number, total: number) =>
  Array.from({ length: total - count }, (_, i) => i);

describe('chooseFrameSource', () => {
  it('uses stills with full coverage', () => {
    const keystrokes = keys(100);
    expect(chooseFrameSource(keystrokes, stillsFor(keystrokes))).toBe('stills');
  });

  it('needs 98% of the keystrokes to have their own still', () => {
    const keystrokes = keys(100);
    expect(chooseFrameSource(keystrokes, stillsFor(keystrokes, without(2, 100)))).toBe('stills');
    expect(chooseFrameSource(keystrokes, stillsFor(keystrokes, without(3, 100)))).toBe('video');
  });

  it('does not credit a dropped keystroke with the next still during fast typing', () => {
    const keystrokes = keys(100, 125);
    const alternate = keystrokes.map((_, i) => i).filter((i) => i % 2 === 1);
    // 20 ms: the next still is then 145 ms after a dropped keydown, inside the 150 ms limit.
    const stills = stillsFor(keystrokes, alternate, 20);
    expect(countUncoveredKeystrokes(keystrokes, stills)).toBe(50);
    expect(chooseFrameSource(keystrokes, stills)).toBe('video');
  });

  it('does not count a still more than 150 ms after its keydown', () => {
    const keystrokes = keys(10, 500);
    expect(chooseFrameSource(keystrokes, stillsFor(keystrokes, undefined, 150))).toBe('stills');
    expect(chooseFrameSource(keystrokes, stillsFor(keystrokes, undefined, 151))).toBe('video');
  });

  it('leaves out unreadable stills', () => {
    const keystrokes = keys(10);
    const stills = stillsFor(keystrokes);
    const unreadable = new Set([stills.items[0].timestampMs]);
    expect(chooseFrameSource(keystrokes, stills, unreadable)).toBe('video');
  });

  it('uses video without stills or keystrokes', () => {
    expect(chooseFrameSource(keys(3), undefined)).toBe('video');
    expect(chooseFrameSource(keys(3), stillsFor(keys(3), []))).toBe('video');
    expect(chooseFrameSource([], stillsFor([]))).toBe('video');
  });
});
