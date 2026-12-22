import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import {
  isValidHomeSample,
  judgeHomePosition,
  resolveHomeAnchors,
} from '../domain/homePositionCheck';
import type { HomeAnchor, HomeCheckResult, HomeSample } from '../domain/homePositionCheck';
import type { TypingSession } from '../domain/typingSession';
import { createHomeCheckRequestId } from '../infra/workerProtocol';
import type { DetectRequest, WorkerResponse } from '../infra/workerProtocol';
import { mapMediaPipeResults } from '../utils/mediapipeUtils';
import type { KeyboardLayout } from '../types/kle';

export const HOME_CHECK_INTERVAL_MS = 400;
export const HOME_CHECK_TIMEOUT_MS = 10_000;
const MAX_BITMAP_WIDTH = 640;

export type HomeCheckState = HomeCheckResult | { status: 'checking' };

interface UseHomePositionCheckOptions {
  layout: KeyboardLayout;
  worker: Worker | null;
  isWorkerReady: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  engineRef: MutableRefObject<TypingSession | null>;
  isMirrored: boolean;
  onShifted: (offsetU: number) => void;
}

interface Run {
  session: TypingSession;
  anchors: HomeAnchor[];
  samples: HomeSample[];
  /** 送信中の要求。createImageBitmap の前から応答が来るまで非 null。 */
  pending: { id: string; width: number; height: number } | null;
  stop: () => void;
}

/**
 * セッション開始直後だけ、共有ワーカーでホーム位置のずれを調べる。
 * 最初の打鍵より後には要求を送らない。
 */
export function useHomePositionCheck(options: UseHomePositionCheckOptions) {
  const [homeCheck, setHomeCheck] = useState<HomeCheckState | null>(null);
  const runRef = useRef<Run | null>(null);
  // タイマーとワーカー応答から常に最新の値を参照する。
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  /** 進行中の run を閉じる。以後は何も受け付けない。 */
  const close = useCallback((): Run | null => {
    const run = runRef.current;
    runRef.current = null;
    run?.stop();
    return run;
  }, []);

  const report = useCallback((result: HomeCheckResult) => {
    setHomeCheck(result);
    if (result.status === 'shifted') optionsRef.current.onShifted(result.offsetU);
  }, []);

  /** 受信済みのサンプルだけで即座に判定する (最初の打鍵・時間切れ)。 */
  const finishHomeCheck = useCallback(() => {
    const run = close();
    if (run) report(judgeHomePosition(run.samples, run.anchors));
  }, [close, report]);

  /** カメラ不一致: 不一致の警告が本題なので、判定もトーストも出さない。 */
  const abortHomeCheck = useCallback(() => {
    if (close()) setHomeCheck({ status: 'unverified' });
  }, [close]);

  /** 停止・録画失敗・アンマウント: 結果を出さない。 */
  const cancelHomeCheck = useCallback(() => {
    close();
    setHomeCheck(null);
  }, [close]);

  const startHomeCheck = useCallback(() => {
    close();
    const { engineRef, layout, worker } = optionsRef.current;
    const session = engineRef.current;
    if (!session || !worker) {
      setHomeCheck({ status: 'unverified' });
      return;
    }

    const handleMessage = (e: MessageEvent<WorkerResponse>) => {
      const message = e.data;
      if (message.type !== 'DETECT_RESULT' && message.type !== 'DETECT_ERROR') return;
      const pending = run.pending;
      // timestamp はセッションごとに戻るので、対応付けは requestId だけで行う。
      if (runRef.current !== run || !pending || message.requestId !== pending.id) return;
      if (optionsRef.current.engineRef.current !== run.session) return;
      run.pending = null;
      if (message.type === 'DETECT_ERROR') return;

      const { mappedTips } = run.session.mapHandsToTips(
        mapMediaPipeResults(message.results),
        pending.width,
        pending.height,
        optionsRef.current.isMirrored
      );
      if (!isValidHomeSample(mappedTips, run.anchors)) return;
      run.samples.push(mappedTips);
      if (judgeHomePosition(run.samples, run.anchors).status === 'aligned') finishHomeCheck();
    };

    const tick = () => {
      const { videoRef, isWorkerReady } = optionsRef.current;
      const video = videoRef.current;
      if (runRef.current !== run || run.pending || !isWorkerReady) return;
      if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const { videoWidth: width, videoHeight: height } = video;
      if (!(width > 0) || !(height > 0)) return;

      const pending = { id: createHomeCheckRequestId(), width, height };
      run.pending = pending;
      const resize =
        width > MAX_BITMAP_WIDTH
          ? {
              resizeWidth: MAX_BITMAP_WIDTH,
              resizeHeight: Math.round((height * MAX_BITMAP_WIDTH) / width),
            }
          : undefined;
      createImageBitmap(video, resize)
        .then((image) => {
          if (runRef.current !== run) {
            image.close();
            return;
          }
          const request: DetectRequest = {
            type: 'DETECT',
            image,
            timestamp: performance.now(),
            requestId: pending.id,
          };
          try {
            worker.postMessage(request, [image]);
          } catch (err) {
            image.close();
            throw err;
          }
        })
        .catch((err) => {
          // 失敗したのはこのサンプルだけ。
          console.error('Home position capture failed:', err);
          if (run.pending === pending) run.pending = null;
        });
    };

    const interval = setInterval(tick, HOME_CHECK_INTERVAL_MS);
    const timeout = setTimeout(finishHomeCheck, HOME_CHECK_TIMEOUT_MS);
    const run: Run = {
      session,
      anchors: resolveHomeAnchors(layout),
      samples: [],
      pending: null,
      stop: () => {
        clearInterval(interval);
        clearTimeout(timeout);
        worker.removeEventListener('message', handleMessage);
      },
    };
    runRef.current = run;
    worker.addEventListener('message', handleMessage);
    setHomeCheck({ status: 'checking' });
    tick();
  }, [close, finishHomeCheck]);

  useEffect(
    () => () => {
      close();
    },
    [close]
  );

  return { homeCheck, startHomeCheck, finishHomeCheck, abortHomeCheck, cancelHomeCheck };
}
