import { describe, expect, it } from 'vitest';
import { parseKLE } from '../kleParser';

const data = [['A', { w: 2 }, 'B'], ['C']];

describe('parseKLE codes', () => {
  it('attaches codes by row and key, skipping metadata objects', () => {
    const layout = parseKLE([{ name: 'meta' }, ...data], false, [['KeyA', 'KeyB'], ['KeyC']]);
    expect(layout.keys.map((key) => key.code)).toEqual(['KeyA', 'KeyB', 'KeyC']);
  });

  it.each([
    ['a missing row', [['KeyA', 'KeyB']]],
    ['an extra row', [['KeyA', 'KeyB'], ['KeyC'], ['KeyD']]],
    ['a missing key', [['KeyA'], ['KeyC']]],
    ['an extra key', [['KeyA', 'KeyB', 'KeyX'], ['KeyC']]],
  ])('throws on %s', (_, codes) => {
    expect(() => parseKLE(data, false, codes)).toThrow(/code table/);
  });

  it('adds no code property without a code table', () => {
    expect(parseKLE(data).keys.some((key) => 'code' in key)).toBe(false);
  });
});
