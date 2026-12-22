import { describe, expect, it } from 'vitest';
import { isSameLayout, parseSessionData, SESSION_SCHEMA_VERSION } from '../sessionFile';
import { TypingSession } from '../typingSession';
import { parseKLE } from '../../utils/kleParser';

const layout = parseKLE([['A', 'B']]);
const legacy = { homography: [1, 0, 0, 0, 1, 0, 0, 0, 1], frames: [], keystrokes: [] };

describe('parseSessionData', () => {
  it('round-trips an export with its schema version and layout', () => {
    const session = new TypingSession(layout, legacy.homography);
    const data = parseSessionData(session.exportSession());
    expect(data.schemaVersion).toBe(SESSION_SCHEMA_VERSION);
    expect(isSameLayout(data.layout!, layout)).toBe(true);
  });

  it('accepts a legacy file without version or layout', () => {
    expect(parseSessionData(JSON.stringify(legacy)).layout).toBeUndefined();
  });

  it.each([
    ['missing arrays', { frames: [] }],
    ['non-array keystrokes', { ...legacy, keystrokes: {} }],
    ['unknown version', { ...legacy, schemaVersion: 2 }],
    ['broken layout', { ...legacy, layout: { width: 1, height: 1, keys: [{ label: 'A' }] } }],
  ])('rejects %s', (_, data) => {
    expect(() => parseSessionData(JSON.stringify(data))).toThrow();
  });
});

describe('isSameLayout', () => {
  it('detects a different legend or position and ignores colours', () => {
    expect(isSameLayout(layout, parseKLE([[{ c: '#000000' }, 'A', 'B']]))).toBe(true);
    expect(isSameLayout(layout, parseKLE([['A', 'C']]))).toBe(false);
    expect(isSameLayout(layout, parseKLE([['A', 'B']], false, [['KeyA', 'KeyB']]))).toBe(false);
    expect(isSameLayout(layout, parseKLE([['A', { x: 1 }, 'B']]))).toBe(false);
  });
});
