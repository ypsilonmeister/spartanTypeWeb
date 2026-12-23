import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { getKeystrokeVerdict } from '../domain/keystrokeStats';
import type { TypingSession } from '../domain/typingSession';
import { createLatestFrameQueue } from '../infra/latestFrameQueue';
import type { LatestFrameQueue } from '../infra/latestFrameQueue';
import { captureVideoBitmap } from '../infra/videoBitmap';
import { createRealtimeRequestId } from '../infra/workerProtocol';
import type { DetectRequest, WorkerResponse } from '../infra/workerProtocol';
import type { KeystrokeLog } from '../types/session';
import { mapMediaPipeResults } from '../utils/mediapipeUtils';
import { translateFingerName } from '../utils/fingerLabels';
import type { RealtimeFeedbackData } from '../components/trainer/RealtimeFeedback';

interface UseRealtimeFeedbackOptions {
  analysisMode: 'offline' | 'realtime';
  worker: Worker | null;
  isWorkerReady: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  sessionStartRef: MutableRefObject<number>;
  engineRef: MutableRefObject<TypingSession | null>;
  isMirrored: boolean;
}

/** 打鍵時点の値。応答が届くまでに変わりうるので、要求と一緒に持ち回る。 */
interface FrameContext {
  session: TypingSession;
  keystroke: KeystrokeLog;
  keystrokeIndex: number;
  timestamp: number;
  sourceWidth: number;
  sourceHeight: number;
  isMirrored: boolean;
}

/** RealtimeFeedbackData から key を除く (union の枝ごと)。 */
type FeedbackBody = RealtimeFeedbackData extends infer D
  ? D extends RealtimeFeedbackData ? Omit<D, 'key'> : never
  : never;

const isStale = (
  { session, keystroke, keystrokeIndex }: FrameContext,
  engine: TypingSession | null
) =>
  engine !== session
  || !session.isSessionActive
  || session.getKeystrokeByIndex(keystrokeIndex) !== keystroke;

export function useRealtimeFeedback({
  analysisMode,
  worker,
  isWorkerReady,
  videoRef,
  sessionStartRef,
  engineRef,
  isMirrored,
}: UseRealtimeFeedbackOptions) {
  const [realtimeFeedback, setRealtimeFeedback] = useState<RealtimeFeedbackData | null>(null);
  const queueRef = useRef<LatestFrameQueue<FrameContext> | null>(null);
  const lastShownRef = useRef<{ keystroke: KeystrokeLog; index: number } | null>(null);

  /** より新しい打鍵の表示が出ていれば何もしない。 */
  const showFeedback = useCallback((
    { session, keystroke, keystrokeIndex }: Pick<FrameContext, 'session' | 'keystroke' | 'keystrokeIndex'>,
    data: FeedbackBody
  ) => {
    const last = lastShownRef.current;
    // 打鍵オブジェクトの一致で、前のセッションの記録を無視する。
    if (last && last.index > keystrokeIndex && session.getKeystrokeByIndex(last.index) === last.keystroke) return;
    lastShownRef.current = { keystroke, index: keystrokeIndex };
    setRealtimeFeedback({ key: keystroke.key, ...data });
  }, []);

  /** 失敗の表示は最新の打鍵だけ。後続の打鍵があればそちらが結果を出す。 */
  const showFailure = useCallback((context: FrameContext) => {
    if (isStale(context, engineRef.current)) return;
    if (context.session.getKeystrokeByIndex(context.keystrokeIndex + 1)) return;
    showFeedback(context, { verdict: 'unknown' });
  }, [engineRef, showFeedback]);

  const captureRealtimeFrame = useCallback((keystrokeIndex: number) => {
    if (analysisMode !== 'realtime' || keystrokeIndex < 0) return;

    const session = engineRef.current;
    const keystroke = session?.getKeystrokeByIndex(keystrokeIndex);
    if (!session || !keystroke) return;

    const video = videoRef.current;
    const queue = queueRef.current;
    if (!isWorkerReady || !worker || !queue || !video
      || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      || !(video.videoWidth > 0) || !(video.videoHeight > 0)) {
      showFeedback({ session, keystroke, keystrokeIndex }, { verdict: 'unknown' });
      return;
    }

    const requestId = createRealtimeRequestId();
    const context: FrameContext = {
      session,
      keystroke,
      keystrokeIndex,
      timestamp: performance.now() - sessionStartRef.current,
      sourceWidth: video.videoWidth,
      sourceHeight: video.videoHeight,
      isMirrored,
    };
    queue.submit({
      requestId,
      context,
      // 待ちに回る場合も打鍵の瞬間のフレームを取り込む。
      capture: () => captureVideoBitmap(video),
      isCurrent: () => !isStale(context, engineRef.current),
      send: image => {
        const request: DetectRequest = {
          type: 'DETECT',
          image,
          timestamp: context.timestamp,
          keystrokeIndex,
          requestId,
        };
        worker.postMessage(request, [image]);
      },
      onError: err => {
        console.error('Realtime frame capture failed:', err);
        showFailure(context);
      },
    });
  }, [analysisMode, engineRef, isMirrored, isWorkerReady, sessionStartRef, showFailure, showFeedback, videoRef, worker]);

  // キューはワーカー 1 つに対応する。engineRef と 2 つの関数は不変なので、
  // 作り直されるのはワーカーが替わったときだけ。
  useEffect(() => {
    if (!worker) return;

    const queue = createLatestFrameQueue<FrameContext>();
    queueRef.current = queue;

    const handleWorkerMessage = (e: MessageEvent<WorkerResponse>) => {
      const message = e.data;
      if (message.type !== 'DETECT_RESULT' && message.type !== 'DETECT_ERROR') return;

      // セッションの確認より先に枠を空ける。
      const settled = queue.settle(message.requestId);
      if (!settled) return;
      const { context } = settled;
      if (isStale(context, engineRef.current)) return;

      if (message.type === 'DETECT_ERROR') {
        showFailure(context);
        return;
      }

      const { session, keystroke, keystrokeIndex } = context;
      // ランドマークは正規化座標なので、縮小前の映像サイズで写す。
      session.processFrame(
        mapMediaPipeResults(message.results),
        context.timestamp,
        context.sourceWidth,
        context.sourceHeight,
        context.isMirrored,
        keystrokeIndex
      );

      const addedFrame = session.getFrames().at(-1);
      const analysis = addedFrame ? session.analyzeKeystrokeRealtime(keystroke, addedFrame) : null;
      const verdict = getKeystrokeVerdict(analysis?.isCorrectFinger);
      if (!analysis || verdict === 'unknown') {
        showFeedback(context, { verdict: 'unknown' });
        return;
      }

      showFeedback(context, {
        verdict,
        expected: translateFingerName(analysis.expectedFinger),
        got: translateFingerName(analysis.predictedFinger)
      });
    };

    worker.addEventListener('message', handleWorkerMessage);
    return () => {
      worker.removeEventListener('message', handleWorkerMessage);
      queue.dispose();
      queueRef.current = null;
    };
  }, [engineRef, showFailure, showFeedback, worker]);

  return {
    realtimeFeedback,
    setRealtimeFeedback,
    captureRealtimeFrame,
  };
}
