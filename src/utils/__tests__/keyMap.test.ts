import { describe, expect, it } from 'vitest';
import { findKeysForCode, matchKLEKey, matchesCode } from '../keyMap';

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

describe('findKeysForCode', () => {
  const key = (label: string, w = 1) => ({ label, w });

  it('prefers labelled space keys over blank ones', () => {
    const keys = [key('', 6), key('Space', 1), key('A')];
    expect(findKeysForCode(keys, 'Space')).toEqual([keys[1]]);
  });

  it('falls back to blank keys of 2U or wider only', () => {
    const keys = [key(''), key('', 2), key('', 6.25), key('A')];
    expect(findKeysForCode(keys, 'Space')).toEqual([keys[1], keys[2]]);
  });

  it('matches other codes by label alone', () => {
    const keys = [key('Shift', 2), key('Shift', 2.75), key('')];
    expect(findKeysForCode(keys, 'ShiftLeft')).toEqual(keys.slice(0, 2));
  });

  it('keeps a space key known by its code even when blank and narrow', () => {
    const keys = [{ label: '', w: 6 }, { label: '', code: 'Space', w: 1 }];
    expect(findKeysForCode(keys, 'Space')).toEqual([keys[1]]);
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
