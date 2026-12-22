import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VirtualKeyboard } from '../VirtualKeyboard';
import { LAYOUT_PRESETS } from '../../../assets/layoutTemplates';
import { parseKLE } from '../../../utils/kleParser';

const { data, codes, isSplit } = LAYOUT_PRESETS['jis-standard'];
const jis = parseKLE(data, isSplit, codes);

const highlighted = (code: string) => {
  const html = renderToStaticMarkup(<VirtualKeyboard layout={jis} activeKeyCode={code} />);
  return [...html.matchAll(/translateY\(2px\)[^>]*>([^<]*)</g)].map((match) => match[1]);
};

describe('VirtualKeyboard pressed-key highlight', () => {
  it.each([
    ['BracketLeft', '@'],
    ['BracketRight', '['],
    ['Backslash', ']'],
    ['ShiftLeft', 'Shift'],
  ])('lights exactly one key for %s', (code, label) => {
    expect(highlighted(code)).toEqual([label]);
  });
});
