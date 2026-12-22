import { describe, expect, it } from 'vitest';
import { matchKLEKey } from '../keyMap';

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
