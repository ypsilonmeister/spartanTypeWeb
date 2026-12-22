export interface CapturedKey {
  key: string;
  code: string;
  timestamp: number;
}

export function subscribeKeyboardCapture(
  onKeyDown: (key: CapturedKey) => void,
  isSessionActive: () => boolean = () => false
): () => void {
  const handleKeyDown = (event: KeyboardEvent) => {
    // Space normally scrolls the page or "clicks" whatever button has focus;
    // during a typing session it must only register as a typed character.
    // While a session runs, printable keys must not trigger browser shortcuts either
    // (Firefox opens quick find on "/" and "'" and steals focus).
    // Shortcuts with a modifier are left alone.
    const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.code === 'Space' || (isPrintable && isSessionActive())) {
      event.preventDefault();
    }

    if (event.repeat) return;

    onKeyDown({
      key: event.key,
      code: event.code,
      // ハンドラが遅れても打鍵の時刻がずれないように、イベントの時刻を使う
      // (performance.now() と同じ原点)。
      timestamp: event.timeStamp
    });
  };

  window.addEventListener('keydown', handleKeyDown);
  return () => {
    window.removeEventListener('keydown', handleKeyDown);
  };
}
