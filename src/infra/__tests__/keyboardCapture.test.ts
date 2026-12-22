import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeKeyboardCapture, type CapturedKey } from '../keyboardCapture';

let target: EventTarget;

function keydown(init: { code: string; key: string; repeat?: boolean; timeStamp: number }) {
  const event = new Event('keydown', { cancelable: true });
  Object.defineProperties(event, {
    code: { value: init.code },
    key: { value: init.key },
    repeat: { value: init.repeat ?? false },
    timeStamp: { value: init.timeStamp },
  });
  target.dispatchEvent(event);
  return event;
}

describe('subscribeKeyboardCapture', () => {
  beforeEach(() => {
    target = new EventTarget();
    vi.stubGlobal('window', target);
    // The handler runs long after the key went down.
    vi.spyOn(performance, 'now').mockReturnValue(9000);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reports event.timeStamp, ignores repeats and keeps Space from scrolling', () => {
    const seen: CapturedKey[] = [];
    const unsubscribe = subscribeKeyboardCapture((key) => seen.push(key));
    const space = keydown({ code: 'Space', key: ' ', timeStamp: 1234 });
    keydown({ code: 'KeyA', key: 'a', repeat: true, timeStamp: 1300 });
    unsubscribe();
    keydown({ code: 'KeyA', key: 'a', timeStamp: 1400 });

    expect(seen).toEqual([{ code: 'Space', key: ' ', timestamp: 1234 }]);
    expect(space.defaultPrevented).toBe(true);
  });
});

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
  afterEach(() => vi.unstubAllGlobals());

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
