import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { useKeyboardLayout } from '../useKeyboardLayout';
import type { KeyboardLayout } from '../../types/kle';

function layoutFor(...args: Parameters<typeof useKeyboardLayout>): KeyboardLayout {
  let layout: KeyboardLayout | undefined;
  const Probe = () => {
    layout = useKeyboardLayout(...args);
    return null;
  };
  renderToStaticMarkup(<Probe />);
  return layout!;
}

describe('useKeyboardLayout', () => {
  it('gives preset keys their codes', () => {
    const layout = layoutFor('jis-standard', null, false);
    expect(layout.keys.find((key) => key.label === '@')?.code).toBe('BracketLeft');
  });

  it('leaves custom KLE uploads to legend matching', () => {
    const layout = layoutFor('custom', [['@', '[']], false);
    expect(layout.keys.map((key) => key.label)).toEqual(['@', '[']);
    expect(layout.keys.some((key) => 'code' in key)).toBe(false);
  });
});
