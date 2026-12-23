import { useCallback, useEffect, useRef } from 'react';
import {
  createKeystrokeStillRecorder,
  type KeystrokeStillRecorder,
} from '../infra/keystrokeStillRecorder';
import type { KeystrokeStills } from '../types/session';

/** 録画セッション 1 本ぶんの静止画レコーダを持つ。React の状態は持たない。 */
export function useKeystrokeStills(videoRef: React.RefObject<HTMLVideoElement | null>) {
  const recorderRef = useRef<KeystrokeStillRecorder | null>(null);

  const disposeStills = useCallback(() => {
    recorderRef.current?.dispose();
    recorderRef.current = null;
  }, []);

  useEffect(() => disposeStills, [disposeStills]);

  const startStills = useCallback(
    (size: { width: number; height: number }, sessionStartMs: number) => {
      disposeStills();
      const video = videoRef.current;
      if (!video) return;
      recorderRef.current = createKeystrokeStillRecorder({ video, size, sessionStartMs });
    },
    [disposeStills, videoRef]
  );

  const captureStill = useCallback((keystrokeIndex: number) => {
    if (keystrokeIndex >= 0) recorderRef.current?.request(keystrokeIndex);
  }, []);

  const stopStills = useCallback(async (): Promise<KeystrokeStills | undefined> => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    return (await recorder?.stop()) ?? undefined;
  }, []);

  return { startStills, captureStill, stopStills, disposeStills };
}
