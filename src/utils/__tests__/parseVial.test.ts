import { describe, expect, it } from 'vitest';
import { parseVial } from '../kleParser';

/** 8 rows x 12 columns, all empty. */
const vial = (cells: [number, number, string][]) => {
  const matrix = Array.from({ length: 8 }, () => Array<string>(12).fill('KC_NO'));
  for (const [row, col, code] of cells) matrix[row][col] = code;
  return { layout: [matrix] };
};

describe('parseVial', () => {
  it('places main keys and thumbs on both halves', () => {
    const layout = parseVial(
      vial([
        [4, 10, 'KC_Q'], [6, 6, 'KC_B'], [6, 11, 'KC_LGUI'], [4, 11, 'KC_SPACE'],
        [0, 0, 'KC_Y'], [2, 4, 'KC_SLASH'], [0, 5, 'KC_ENTER'], [2, 5, 'KC_BSPACE'],
      ])
    );
    expect(Object.fromEntries(layout.keys.map((k) => [k.label, [k.x, k.y]]))).toEqual({
      Q: [0, 0], B: [4, 2], Win: [2, 3], Space: [4, 3],
      Y: [7, 0], '/': [11, 2], Enter: [7, 3], Backspace: [9, 3],
    });
    expect(layout).toMatchObject({ width: 12, height: 4, isSplit: true });
  });

  it('reads the tap code of tap-hold keys and skips empty cells', () => {
    const layout = parseVial(vial([[6, 10, 'LSFT_T(KC_Z)'], [5, 10, 'LCTL_T(KC_SCOLON)'], [4, 10, '-1']]));
    expect(layout.keys.map((k) => k.label)).toEqual([';', 'Z']);
  });

  it('treats the numeric -1 that Vial writes as an empty cell', () => {
    const data = vial([[4, 10, 'KC_Q']]);
    const row: (string | number)[] = data.layout[0][3];
    row.fill(-1);
    data.layout[0][4][9] = -1 as unknown as string;
    expect(parseVial(data).keys.map((k) => k.label)).toEqual(['Q']);
  });

  it.each([
    ['KC_SCLN', ';'], ['KC_SEMICOLON', ';'], ['KC_BSPC', 'Backspace'], ['KC_ENT', 'Enter'],
    ['KC_SPC', 'Space'], ['KC_COMM', ','], ['KC_SLSH', '/'], ['KC_LBRC', '['], ['KC_QUOT', "'"],
    ['KC_RSFT', 'Shift'], ['LSFT_T(KC_SLSH)', '/'],
  ])('labels %s as %j', (code, label) => {
    expect(parseVial(vial([[4, 10, code]])).keys[0].label).toBe(label);
  });

  it('rejects a key in an unmapped cell', () => {
    expect(() => parseVial(vial([[3, 0, 'KC_A']]))).toThrow(/Row 3, Col 0: KC_A/);
  });

  it.each([{}, { layout: [] }, { layout: ['x'] }])('rejects an invalid matrix %j', (data) => {
    expect(() => parseVial(data)).toThrow(/Invalid Vial/);
  });
});
