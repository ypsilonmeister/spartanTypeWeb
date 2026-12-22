import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS, type LayoutPresetId } from '../layoutTemplates';
import { parseKLE } from '../../utils/kleParser';
import { findTargetKey, getExpectedFinger } from '../../domain/fingerAnalysis';

/** "code=legend" per key, written by hand and independently of the preset code tables. */
type Rows = string[];

const US_DIGITS = 'Backquote=` Digit1=1 Digit2=2 Digit3=3 Digit4=4 Digit5=5 Digit6=6';
const US_RIGHT_DIGITS = 'Digit7=7 Digit8=8 Digit9=9 Digit0=0 Minus=- Equal== Backspace=Backspace';
const JIS_DIGITS = 'Backquote=半角 Digit1=1 Digit2=2 Digit3=3 Digit4=4 Digit5=5 Digit6=6';
const JIS_RIGHT_DIGITS = 'Digit7=7 Digit8=8 Digit9=9 Digit0=0 Minus=- Equal=^ IntlYen=¥ Backspace=BS';
const TOP_LEFT = 'Tab=Tab KeyQ=Q KeyW=W KeyE=E KeyR=R KeyT=T';
const US_TOP_RIGHT = 'KeyY=Y KeyU=U KeyI=I KeyO=O KeyP=P BracketLeft=[ BracketRight=] Backslash=\\';
const JIS_TOP_RIGHT = 'KeyY=Y KeyU=U KeyI=I KeyO=O KeyP=P BracketLeft=@ BracketRight=[ Enter=Enter';
const HOME_LEFT = 'KeyA=A KeyS=S KeyD=D KeyF=F KeyG=G';
const HOME_RIGHT = 'KeyH=H KeyJ=J KeyK=K KeyL=L Semicolon=;';
const BOTTOM_LEFT = 'ShiftLeft=Shift KeyZ=Z KeyX=X KeyC=C KeyV=V KeyB=B';
const BOTTOM_RIGHT = 'KeyN=N KeyM=M Comma=, Period=. Slash=/';
const MODS_LEFT = 'ControlLeft=Ctrl MetaLeft=Win AltLeft=Alt';

const US_UPPER: Rows = [
  `${US_DIGITS} ${US_RIGHT_DIGITS}`,
  `${TOP_LEFT} ${US_TOP_RIGHT}`,
];
const JIS_ROWS: Rows = [
  `${JIS_DIGITS} ${JIS_RIGHT_DIGITS}`,
  `${TOP_LEFT} ${JIS_TOP_RIGHT}`,
  `CapsLock=Caps ${HOME_LEFT} ${HOME_RIGHT} Quote=: Backslash=]`,
  `${BOTTOM_LEFT} ${BOTTOM_RIGHT} IntlRo=_ ShiftRight=Shift`,
];
const usRows = (caps: string, bottom: string): Rows => [
  ...US_UPPER,
  `CapsLock=${caps} ${HOME_LEFT} ${HOME_RIGHT} Quote=' Enter=Enter`,
  `${BOTTOM_LEFT} ${BOTTOM_RIGHT} ShiftRight=Shift`,
  `${MODS_LEFT} ${bottom}`,
];

const EXPECTED: Record<LayoutPresetId, Rows> = {
  'us-standard': usRows('Caps\u00a0Lock', 'Space= AltRight=Alt MetaRight=Win ContextMenu=Menu ControlRight=Ctrl'),
  'us-split': usRows('Caps', 'Space=Space Space=Space AltRight=Alt MetaRight=Win ControlRight=Ctrl'),
  'jis-standard': [
    ...JIS_ROWS,
    `${MODS_LEFT} NonConvert=無変換 Space=Space Convert=変換 KanaMode=かな AltRight=Alt ControlRight=Ctrl`,
  ],
  'jis-split': [
    ...JIS_ROWS,
    `${MODS_LEFT} NonConvert=無変換 Space=Space Space=Space Convert=変換 KanaMode=かな AltRight=Alt ControlRight=Ctrl`,
  ],
  'split-36': [
    'KeyQ=Q KeyW=W KeyE=E KeyR=R KeyT=T KeyY=Y KeyU=U KeyI=I KeyO=O KeyP=P',
    `${HOME_LEFT} ${HOME_RIGHT}`,
    `KeyZ=Z KeyX=X KeyC=C KeyV=V KeyB=B ${BOTTOM_RIGHT}`,
    'Tab=Tab Space=Space Escape=Esc Enter=Enter Backspace=Backspace Delete=Del',
  ],
};

// Entries are space separated, so the one legend containing a space is written with U+00A0.
const pairs = (rows: Rows) =>
  rows.flatMap((row) => row.split(' ')).map((entry) => {
    const at = entry.indexOf('=');
    return [entry.slice(0, at), entry.slice(at + 1).replace('\u00a0', ' ')];
  });

describe.each(Object.keys(LAYOUT_PRESETS) as LayoutPresetId[])('%s preset', (id) => {
  const { data, codes, isSplit } = LAYOUT_PRESETS[id];
  const layout = parseKLE(data, isSplit, codes);

  it('has one code per key, row by row', () => {
    const rows = data.filter(Array.isArray).map((row) => row.filter((item) => typeof item === 'string'));
    expect(codes.map((row) => row.length)).toEqual(rows.map((row) => row.length));
  });

  it('puts every code on the key with the expected legend', () => {
    // split(' ') cannot tell an empty legend from a missing one, so compare pairs exactly.
    expect(layout.keys.map((key) => [key.code, key.label])).toEqual(pairs(EXPECTED[id]));
  });

  it('has unique codes, apart from the two Space keys of the 60% split presets', () => {
    const all = codes.flat();
    const duplicates = all.filter((code, i) => all.indexOf(code) !== i);
    expect(all.every((code) => code.length > 0)).toBe(true);
    expect(duplicates).toEqual(id === 'us-split' || id === 'jis-split' ? ['Space'] : []);
  });

  it('resolves every code to its own key, with a finger rule', () => {
    for (const key of layout.keys) {
      const code = key.code!;
      const target = findTargetKey(layout, code);
      // For the duplicated Space this is the left one.
      expect(target, code).toBe(layout.keys.find((k) => k.code === code));
      expect(getExpectedFinger(layout, code, target!), code).not.toBe('Unknown');
    }
  });

  it('keeps the geometry and legends of the plain KLE data', () => {
    expect(layout).toEqual({
      ...parseKLE(data, isSplit),
      keys: parseKLE(data, isSplit).keys.map((key, i) => ({ ...key, code: codes.flat()[i] })),
    });
  });
});
