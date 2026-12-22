import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { isUsableSize } from '../domain/cameraCompatibility';
import type { CalibrationCameraSize } from '../types/calibration';

const EVENTS = ['loadedmetadata', 'resize', 'emptied'] as const;

/**
 * video の現在の画素サイズ。読み取った stream と組で持ち、stream が外れたり
 * 差し替わったりした描画では (emptied が来なくても) null を返す。
 */
export function useVideoSize(
  videoRef: RefObject<HTMLVideoElement | null>,
  stream: MediaStream | null
): CalibrationCameraSize | null {
  const [measured, setMeasured] = useState<{
    stream: MediaStream;
    size: CalibrationCameraSize | null;
  } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;

    const read = () => {
      const size = { width: video.videoWidth, height: video.videoHeight };
      setMeasured({ stream, size: isUsableSize(size) ? size : null });
    };
    // 読み込み済みの video はイベントが来ないので、まず一度読む。
    read();
    EVENTS.forEach((name) => video.addEventListener(name, read));
    return () => EVENTS.forEach((name) => video.removeEventListener(name, read));
  }, [videoRef, stream]);

  return stream && measured?.stream === stream ? measured.size : null;
}
