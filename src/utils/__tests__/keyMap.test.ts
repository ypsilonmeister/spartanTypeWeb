import { describe, expect, it } from 'vitest';
import { matchKLEKey, matchesCode } from '../keyMap';

describe('matchKLEKey', () => {
  it.each([
    ['?\n/', 'Slash'],
    ['/', 'Slash'],
    ['!\n1', 'Digit1'],
    ['q', 'KeyQ'],
    [' CAPS LOCK ', 'CapsLock'],
    ['BS', 'Backspace'],
    ['', 'Space'],
    ['Space', 'Space'],
  ])('matches %j to %s', (label, code) => {
    expect(matchKLEKey(label, code)).toBe(true);
  });

  it.each([
    ['A', 'KeyS'],
    ['', 'KeyA'],
    ['F13', 'F13'],
  ])('does not match %j to %s', (label, code) => {
    expect(matchKLEKey(label, code)).toBe(false);
  });
});

describe('matchesCode', () => {
  it('lets an explicit code win over a conflicting legend', () => {
    const key = { label: '[', code: 'BracketRight' };
    expect(matchesCode(key, 'BracketLeft')).toBe(false);
    expect(matchesCode(key, 'BracketRight')).toBe(true);
  });

  it('falls back to the legend for a key without a code', () => {
    expect(matchesCode({ label: '[' }, 'BracketLeft')).toBe(true);
  });
});
