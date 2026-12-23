import { useCallback, useEffect, useRef } from 'react';
import type { CalibrationCameraSize } from '../types/calibration';
import {
  selectSupportedRecordingMimeType,
  startMediaRecorderWithConfirmation,
} from '../utils/mediaRecording';

const RECORDING_MAX_WIDTH = 960;
/**
 * 録画フレームレート。打鍵ごとの静止画が使えず動画を解析するときは、wall 時間が
 * 「総フレーム数 ÷ 端末のデコード上限 (~85fps)」を下回れないため、ここがその経路の速度の床になる。
 * 解析は打鍵ごとに 1 フレームしか使わない (domain/frameTargetSelector.ts) ため、15fps (公称粒度 67ms。rAF 間引きの都合で実際は
 * 約 80ms になることもある) にしている。録画中のメインスレッド負荷も半分になる。
 */
const RECORDING_FPS = 15;
const RECORDING_FRAME_INTERVAL_MS = 1000 / RECORDING_FPS;
const RECORDING_VIDEO_BITS_PER_SECOND = 1_500_000;

const getEvenSize = (value: number) => Math.max(2, Math.round(value / 2) * 2);

const getRecordingSize = (sourceWidth: number, sourceHeight: number): CalibrationCameraSize => {
  if (sourceWidth <= RECORDING_MAX_WIDTH) {
    return { width: getEvenSize(sourceWidth), height: getEvenSize(sourceHeight) };
  }

  const scale = RECORDING_MAX_WIDTH / sourceWidth;
  return {
    width: getEvenSize(RECORDING_MAX_WIDTH),
    height: getEvenSize(sourceHeight * scale)
  };
};

interface UseSessionRecorderOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  calibrationCameraSize?: CalibrationCameraSize;
}

export function useSessionRecorder({
  videoRef,
  calibrationCameraSize,
}: UseSessionRecorderOptions) {
  const recordingCanvasRef = useRef<HTMLCanvasElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingAnimationFrameRef = useRef<number | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingCameraSizeRef = useRef<CalibrationCameraSize | undefined>(calibrationCameraSize);
  /** 録画動画の t=0 の推定値 (performance.now() 基準)。測れなければ null。 */
  const videoOriginRef = useRef<number | null>(null);

  const stopRecordingCapture = useCallback(() => {
    if (recordingAnimationFrameRef.current !== null) {
      cancelAnimationFrame(recordingAnimationFrameRef.current);
      recordingAnimationFrameRef.current = null;
    }

    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
  }, []);

  useEffect(() => stopRecordingCapture, [stopRecordingCapture]);

  const startOfflineRecording = useCallback(
    async (onAsyncError?: (error: Error) => void): Promise<void> => {
      videoOriginRef.current = null;
      const video = videoRef.current;
      const canvas = recordingCanvasRef.current;
      if (!video || !canvas) {
        throw new Error('Recording video or canvas is not ready.');
      }
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('MediaRecorder is not supported in this browser.');
      }
      if (typeof canvas.captureStream !== 'function') {
        throw new Error('canvas.captureStream is not supported in this browser.');
      }

      const mimeType = typeof MediaRecorder.isTypeSupported === 'function'
        ? selectSupportedRecordingMimeType(MediaRecorder.isTypeSupported.bind(MediaRecorder))
        : undefined;

      recordedChunksRef.current = [];

      const sourceWidth = video.videoWidth || 640;
      const sourceHeight = video.videoHeight || 480;
      recordingCameraSizeRef.current = calibrationCameraSize ?? { width: sourceWidth, height: sourceHeight };

      const recordingSize = getRecordingSize(sourceWidth, sourceHeight);
      canvas.width = recordingSize.width;
      canvas.height = recordingSize.height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not create recording canvas context.');
      }

      try {
        // rAF は表示リフレッシュ (60Hz 等) で回るが、描画は録画レートに間引く。
        // captureStream(fps) はキャンバスが変化したときだけフレームを取るので、
        // 描画しなければエンコードもされない = 録画中のタイピングを邪魔しない。
        let lastDrawAt = -Infinity;
        let originPending = false;
        const drawFrame = (now: number) => {
          if (
            now - lastDrawAt >= RECORDING_FRAME_INTERVAL_MS
            && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
          ) {
            ctx.drawImage(video, 0, 0, recordingSize.width, recordingSize.height);
            lastDrawAt = now;
          }
          // 動画の t=0 はキャンバスがコミットされた時点。rAF はコミット直前に走るので、
          // 描画直後にメインスレッドが詰まっても追従する (描画時刻だと詰まった分ずれる)。
          if (originPending) {
            originPending = false;
            videoOriginRef.current = performance.now();
          }
          recordingAnimationFrameRef.current = requestAnimationFrame(drawFrame);
        };

        const recordingStream = canvas.captureStream(RECORDING_FPS);
        recordingStreamRef.current = recordingStream;

        const options: MediaRecorderOptions = {
          videoBitsPerSecond: RECORDING_VIDEO_BITS_PER_SECOND,
        };
        if (mimeType) {
          options.mimeType = mimeType;
        }

        const recorder = new MediaRecorder(recordingStream, options);
        mediaRecorderRef.current = recorder;

        // recorder.start() はこの呼び出しの中で同期的に実行される。
        const started = startMediaRecorderWithConfirmation({
          recorder,
          onChunk: (chunk) => recordedChunksRef.current.push(chunk),
          onCleanup: () => {
            stopRecordingCapture();
            if (mediaRecorderRef.current === recorder) {
              mediaRecorderRef.current = null;
            }
          },
          onAsyncError,
        });
        started.catch(() => {}); // 下の描画が throw しても未処理の rejection を残さない

        // start() と同じタスクで最初の描画をする (録画フレームが start() より前にならない)。
        // start() が同期的に失敗していれば onCleanup が ref を外しているので描かない。
        if (mediaRecorderRef.current === recorder) {
          drawFrame(performance.now());
          originPending = lastDrawAt !== -Infinity;
        }
        await started;

        console.log(
          `[Recording] Capturing ${sourceWidth}x${sourceHeight} as ` +
          `${recordingSize.width}x${recordingSize.height} at ${RECORDING_FPS}fps ` +
          `using ${recorder.mimeType || mimeType || 'browser default'}.`
        );
      } catch (err) {
        stopRecordingCapture();
        mediaRecorderRef.current = null;
        throw err;
      }
    },
    [calibrationCameraSize, stopRecordingCapture, videoRef]
  );

  const stopOfflineRecording = useCallback((): Promise<Blob | null> => (
    new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        let settled = false;
        const finish = (blob: Blob | null) => {
          if (settled) return;
          settled = true;
          recorder.onstop = null;
          recorder.onerror = null;
          stopRecordingCapture();
          if (mediaRecorderRef.current === recorder) {
            mediaRecorderRef.current = null;
          }
          resolve(blob);
        };

        const previousOnError = recorder.onerror;
        recorder.onerror = (event) => {
          previousOnError?.call(recorder, event);
          finish(null);
        };

        recorder.onstop = () => {
          const recordedMimeType = recorder.mimeType
            || recordedChunksRef.current.find((chunk) => chunk.type)?.type
            || 'video/webm';
          const blob = new Blob(recordedChunksRef.current, { type: recordedMimeType });
          finish(blob);
        };

        try {
          recorder.stop();
        } catch {
          finish(null);
        }
        return;
      }

      stopRecordingCapture();
      mediaRecorderRef.current = null;
      resolve(null);
    })
  ), [stopRecordingCapture]);

  return {
    recordingCanvasRef,
    recordingCameraSizeRef,
    videoOriginRef,
    startOfflineRecording,
    stopOfflineRecording,
    stopRecordingCapture,
  };
}
