import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeKeyboardCapture } from '../keyboardCapture';

afterEach(() => vi.unstubAllGlobals());

function press(init: Record<string, unknown>, active: boolean) {
  const target = new EventTarget();
  vi.stubGlobal('window', target);
  const onKeyDown = vi.fn();
  const unsubscribe = subscribeKeyboardCapture(onKeyDown, () => active);
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...init,
  });
  target.dispatchEvent(event);
  unsubscribe();
  return { prevented: event.defaultPrevented, onKeyDown };
}

describe('subscribeKeyboardCapture preventDefault', () => {
  it.each([
    ['/ in a session', { key: '/', code: 'Slash' }, true, true],
    ["' in a session", { key: "'", code: 'Quote' }, true, true],
    ['/ outside a session', { key: '/', code: 'Slash' }, false, false],
    ['Space outside a session', { key: ' ', code: 'Space' }, false, true],
    ['Tab', { key: 'Tab', code: 'Tab' }, true, false],
    ['Ctrl+R', { key: 'r', code: 'KeyR', ctrlKey: true }, true, false],
    ['Cmd+L', { key: 'l', code: 'KeyL', metaKey: true }, true, false],
  ])('%s', (_, init, active, prevented) => {
    expect(press(init, active).prevented).toBe(prevented);
  });

  it('cancels auto-repeat without reporting it', () => {
    const { prevented, onKeyDown } = press({ key: '/', code: 'Slash', repeat: true }, true);
    expect(prevented).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();
  });
});
