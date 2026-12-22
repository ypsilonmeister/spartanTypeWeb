// Layout templates in KLE format.
// Simple, flat, single-level structures that parseKLE can understand.

export const US_60_STANDARD_DATA: unknown[] = [
  [{ a: 4 }, "`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", { w: 2 }, "Backspace"],
  [{ w: 1.5 }, "Tab", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]", { w: 1.5 }, "\\"],
  [{ w: 1.75 }, "Caps Lock", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "'", { w: 2.25 }, "Enter"],
  [{ w: 2.25 }, "Shift", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", { w: 2.75 }, "Shift"],
  [{ w: 1.25 }, "Ctrl", { w: 1.25 }, "Win", { w: 1.25 }, "Alt", { w: 6.25 }, "", { w: 1.25 }, "Alt", { w: 1.25 }, "Win", { w: 1.25 }, "Menu", { w: 1.25 }, "Ctrl"]
];

export const JIS_60_STANDARD_DATA: unknown[] = [
  [{ a: 4 }, "半角", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "^", "¥", "BS"],
  [{ w: 1.5 }, "Tab", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "@", "[", { w: 1.5 }, "Enter"],
  [{ w: 1.75 }, "Caps", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", ":", "]"],
  [{ w: 2.25 }, "Shift", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", "_", { w: 1.75 }, "Shift"],
  [{ w: 1.25 }, "Ctrl", { w: 1 }, "Win", { w: 1.25 }, "Alt", { w: 1 }, "無変換", { w: 3.5 }, "Space", { w: 1 }, "変換", { w: 1 }, "かな", { w: 1.25 }, "Alt", { w: 1.25 }, "Ctrl"]
];

export const US_60_SPLIT_DATA: unknown[] = [
  [{ a: 4 }, "`", "1", "2", "3", "4", "5", "6", { x: 2 }, "7", "8", "9", "0", "-", "=", "Backspace"],
  [{ w: 1.5 }, "Tab", "Q", "W", "E", "R", "T", { x: 2 }, "Y", "U", "I", "O", "P", "[", "]", { w: 1.5 }, "\\"],
  [{ w: 1.75 }, "Caps", "A", "S", "D", "F", "G", { x: 2 }, "H", "J", "K", "L", ";", "'", { w: 2.25 }, "Enter"],
  [{ w: 2.25 }, "Shift", "Z", "X", "C", "V", "B", { x: 2 }, "N", "M", ",", ".", "/", { w: 2.75 }, "Shift"],
  [{ w: 1.25 }, "Ctrl", { w: 1.25 }, "Win", { w: 1.25 }, "Alt", { w: 3 }, "Space", { x: 2, w: 3 }, "Space", { w: 1.25 }, "Alt", { w: 1.25 }, "Win", { w: 1.25 }, "Ctrl"]
];

export const JIS_60_SPLIT_DATA: unknown[] = [
  [{ a: 4 }, "半角", "1", "2", "3", "4", "5", "6", { x: 2 }, "7", "8", "9", "0", "-", "^", "¥", "BS"],
  [{ w: 1.5 }, "Tab", "Q", "W", "E", "R", "T", { x: 2 }, "Y", "U", "I", "O", "P", "@", "[", { w: 1.5 }, "Enter"],
  [{ w: 1.75 }, "Caps", "A", "S", "D", "F", "G", { x: 2 }, "H", "J", "K", "L", ";", ":", "]"],
  [{ w: 2.25 }, "Shift", "Z", "X", "C", "V", "B", { x: 2 }, "N", "M", ",", ".", "/", "_", { w: 1.75 }, "Shift"],
  [{ w: 1.25 }, "Ctrl", { w: 1 }, "Win", { w: 1.25 }, "Alt", "無変換", { w: 2.25 }, "Space", { x: 2, w: 2.25 }, "Space", "変換", "かな", { w: 1.25 }, "Alt", { w: 1.25 }, "Ctrl"]
];

// 36-key split column-staggered layout (3x5 + 3 thumbs).
// The y modifiers below are relative KLE offsets. They keep each physical column
// at a consistent vertical offset across Q/A/Z, W/S/X, etc.
export const SPLIT_36_DATA: unknown[] = [
  [
    { a: 4, y: 0.35 }, "Q",
    { y: -0.20 }, "W",
    { y: -0.15 }, "E",
    { y: 0.10 }, "R",
    { y: 0.10 }, "T",
    { x: 2 }, "Y",
    { y: -0.10 }, "U",
    { y: -0.10 }, "I",
    { y: 0.15 }, "O",
    { y: 0.20 }, "P"
  ],
  [
    "A",
    { y: -0.20 }, "S",
    { y: -0.15 }, "D",
    { y: 0.10 }, "F",
    { y: 0.10 }, "G",
    { x: 2 }, "H",
    { y: -0.10 }, "J",
    { y: -0.10 }, "K",
    { y: 0.15 }, "L",
    { y: 0.20 }, ";"
  ],
  [
    "Z",
    { y: -0.20 }, "X",
    { y: -0.15 }, "C",
    { y: 0.10 }, "V",
    { y: 0.10 }, "B",
    { x: 2 }, "N",
    { y: -0.10 }, "M",
    { y: -0.10 }, ",",
    { y: 0.15 }, ".",
    { y: 0.20 }, "/"
  ],
  [
    { x: 2, y: 0.15 }, "Tab",
    { y: 0.15 }, "Space",
    { y: -0.15 }, "Esc",
    { x: 2 }, "Enter",
    { y: 0.15 }, "Backspace",
    { y: -0.15 }, "Del"
  ]
];

// KeyboardEvent.code of each preset key, in the same row and key order as the
// KLE data above (modifier objects not counted). Legends cannot stand in for
// these: e.g. the JIS "[" key sends BracketRight.
const row = (codes: string) => codes.split(' ');

const US_NUMBER_ROW = row('Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace');
const US_TOP_ROW = row('Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Backslash');
const US_HOME_ROW = row('CapsLock KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Enter');
const US_SHIFT_ROW = row('ShiftLeft KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight');
const US_ROWS = [US_NUMBER_ROW, US_TOP_ROW, US_HOME_ROW, US_SHIFT_ROW];

const JIS_ROWS = [
  row('Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal IntlYen Backspace'),
  row('Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter'),
  row('CapsLock KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backslash'),
  row('ShiftLeft KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash IntlRo ShiftRight'),
];

const US_STANDARD_CODES = [
  ...US_ROWS,
  row('ControlLeft MetaLeft AltLeft Space AltRight MetaRight ContextMenu ControlRight'),
];
const US_SPLIT_CODES = [
  ...US_ROWS,
  row('ControlLeft MetaLeft AltLeft Space Space AltRight MetaRight ControlRight'),
];
const JIS_STANDARD_CODES = [
  ...JIS_ROWS,
  row('ControlLeft MetaLeft AltLeft NonConvert Space Convert KanaMode AltRight ControlRight'),
];
const JIS_SPLIT_CODES = [
  ...JIS_ROWS,
  row('ControlLeft MetaLeft AltLeft NonConvert Space Space Convert KanaMode AltRight ControlRight'),
];
const SPLIT_36_CODES = [
  row('KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP'),
  row('KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon'),
  row('KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash'),
  row('Tab Space Escape Enter Backspace Delete'),
];

export type LayoutPresetId = 'us-standard' | 'jis-standard' | 'us-split' | 'jis-split' | 'split-36';

export const LAYOUT_PRESETS: Record<LayoutPresetId, { name: string, data: unknown[], codes: string[][], isSplit: boolean }> = {
  'us-standard': {
    name: 'US Standard 60%',
    data: US_60_STANDARD_DATA,
    codes: US_STANDARD_CODES,
    isSplit: false
  },
  'jis-standard': {
    name: 'JIS Standard 60%',
    data: JIS_60_STANDARD_DATA,
    codes: JIS_STANDARD_CODES,
    isSplit: false
  },
  'us-split': {
    name: 'US Split 60%',
    data: US_60_SPLIT_DATA,
    codes: US_SPLIT_CODES,
    isSplit: true
  },
  'jis-split': {
    name: 'JIS Split 60%',
    data: JIS_60_SPLIT_DATA,
    codes: JIS_SPLIT_CODES,
    isSplit: true
  },
  'split-36': {
    name: 'Split 36-key',
    data: SPLIT_36_DATA,
    codes: SPLIT_36_CODES,
    isSplit: true
  }
};
