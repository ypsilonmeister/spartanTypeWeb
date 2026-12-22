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
