import { TypingSession } from '../domain/typingSession';
import {
  createFrameTargetSelector,
  DEFAULT_FRAME_TARGET_OPTIONS,
  type FrameTargetSelectorOptions,
} from '../domain/frameTargetSelector';
import {
  cropRectForHand,
  DEFAULT_OTHER_HAND_FALLBACK,
  expectedHandForKeystroke,
  needsOtherHandInference,
  otherHand,
  uncropHands,
  type CropRect,
} from '../domain/frameCrop';
import { estimateRemainingMs } from '../domain/analysisEta';
import type { KeyboardLayout } from '../types/kle';
import type { ReplayFixture, ReplayFrame } from '../types/replay';
import type { HandData, HandSide, SessionData, UnanalyzedSessionData } from '../types/session';
import { mapMediaPipeResults } from '../utils/mediapipeUtils';
import {
  createSetOptionsRequestId,
  isHomeCheckRequestId,
  isRealtimeRequestId,
  type DetectRequest,
  type SetOptionsRequest,
  type WorkerResponse,
} from './workerProtocol';
import {
  createVideoFrameSource,
  type CaptureRegion,
  type FrameDecision,
  type VideoFrameSource,
} from './videoFrameSource';
import { createAnalysisProfiler } from './analysisProfiler';

const ANALYSIS_PLAYBACK_RATE = 3;
const MAX_PENDING_FRAMES = 2;
const FINALIZE_MAX_RETRIES = 100;
const FINALIZE_RETRY_DELAY_MS = 100;
/**
 * 打鍵あたりの推論フレーム。既定は keydown 以降の最初の 1 枚 (F=1)。
 * 実測: 推論は端末によらず入力解像度に依存せず、Blackview Tab 7 Pro (Mali-G57) で
 * 150〜190ms/frame。wall ≈ max(duration / 3, 打鍵数 × F × 推論時間) になるので、
 * F を増やすのは精度データを見てから。
 */
const FRAME_TARGET_OPTIONS: FrameTargetSelectorOptions = DEFAULT_FRAME_TARGET_OPTIONS;

/**
 * 「期待する手」だけを推論する設定。
 *
 * 打鍵から期待指 (= 期待する手) が分かるので、その手が写っている側だけを切り出して
 * numHands: 1 で推論すれば landmark モデルを 2 回走らせずに済む (推論 −35〜40%)。
 * 期待指がキーの上 (0.5U 以内) で最近傍になっていなければ (逆の手で打った・別の指で
 * 打った等) もう片方の側も推論して両手ぶん合成し、両手を見たうえで判定する。
 * 期待する手のどこかの指が近くにいるだけでは確定させない (Issue #21)。
 */
const EXPECTED_HAND_CROP = {
  enabled: true,
  /** 切り出し幅 / フレーム幅。中央線を 10% 越えて、中央付近のキーで手が境界にまたがるのを避ける。 */
  widthRatio: 0.6,
  /** 期待指がキーの上にいないとき、もう片方の手も推論して合成する。 */
  fallbackToOtherHand: true,
  /** もう片方の手も推論するかのしきい値 (frameCrop.needsOtherHandInference)。 */
  otherHandFallback: DEFAULT_OTHER_HAND_FALLBACK,
  /** SET_OPTIONS の応答をこれだけ待って来なければ切り出しを諦めて全体推論に落ちる。 */
  setOptionsTimeoutMs: 5000,
};

/**
 * 解析中のワーカー設定。別々の打鍵の切り出しを続けて推論するので、前の要求の手の位置を
 * 引き継ぐ VIDEO モードではなく IMAGE モードにする (Issue #27)。
 */
const ANALYSIS_WORKER_OPTIONS = { numHands: 1, runningMode: 'IMAGE' } as const;
/** 通常時 (realtime feedback と共有) の設定。解析後に戻す。 */
const DEFAULT_WORKER_OPTIONS = { numHands: 2, runningMode: 'VIDEO' } as const;

const REGION_FULL = 'full';
const REGION_EXPECTED = 'expected';
const REGION_OTHER = 'other';

/** 切り出したフレーム 1 枚ぶんの進行状態 (動画時刻で引く)。 */
interface PendingCrop {
  keystrokeIndices: number[];
  rects: Partial<Record<string, CropRect>>;
  /** フォールバック用に保持している、もう片方の側の画像。 */
  otherBitmap: ImageBitmap | null;
  /** フォールバック中に保持している、期待する手の検出結果。 */
  expectedHands: HandData[] | null;
}

export type OfflineAnalysisStatus = 'preparing' | 'analyzing' | 'paused' | 'finalizing';

export interface OfflineAnalysisProgress {
  progress?: number;
  status?: OfflineAnalysisStatus;
  /** null while there is not enough data for an estimate. */
  remainingMs?: number | null;
}

/** Inference bookkeeping of one captured frame, for the ETA and the coverage. */
interface FrameWork {
  keystrokeIndices: number[];
  targets: number;
  inferenceMs: number;
  sentAt: number;
}

interface OfflineAnalysisOptions {
  unanalyzedData: UnanalyzedSessionData;
  layout: KeyboardLayout;
  worker: Worker;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  onProgress: (progress: OfflineAnalysisProgress) => void;
  onComplete: (data: SessionData) => void;
  /** At most once, after cleanup; never after cancel or completion. */
  onError: (error: Error) => void;
  /** 指定時のみランドマーク列を保持し、onComplete の直前にリプレイ用データとして渡す。 */
  onReplayCapture?: (fixture: ReplayFixture) => void;
}

export interface OfflineAnalysisRun {
  cancel: () => void;
}

export function runOfflineAnalysis(options: OfflineAnalysisOptions): OfflineAnalysisRun {
  const {
    unanalyzedData,
    layout,
    worker,
    video,
    canvas,
    onProgress,
    onComplete,
    onError,
    onReplayCapture,
  } = options;

  const profiler = createAnalysisProfiler();
  // ワーカーへ送った時刻を「動画時刻|領域」で引くための表。転送 + キュー待ちの算出に使う。
  const frameSentAt = new Map<string, number>();
  const pendingCrops = new Map<number, PendingCrop>();
  const mirror = unanalyzedData.isMirrored ?? true;

  const session = new TypingSession(
    layout,
    unanalyzedData.homography,
    unanalyzedData.calibrationCameraSize,
    unanalyzedData.calibrationQuality
  );

  // 打鍵時刻はセッション開始が 0、動画時刻は録画の先頭が 0 で、原点が違う。
  // 保存・比較はすべてセッション時刻で行い、変換はこのファイルで一度だけする:
  //   sessionMs = videoMs + videoOriginOffsetMs
  // 動画時刻のままのもの (pendingCrops / frameSentAt / worker / onFrame) は識別キー。
  // 未計測は 0 として扱う。
  const measuredOffsetMs = Number.isFinite(unanalyzedData.videoOriginOffsetMs)
    ? unanalyzedData.videoOriginOffsetMs
    : undefined;
  const videoOriginOffsetMs = measuredOffsetMs ?? 0;
  const offsetField = measuredOffsetMs === undefined
    ? {}
    : { videoOriginOffsetMs: measuredOffsetMs };

  const frameTargets = createFrameTargetSelector(
    unanalyzedData.keystrokes.map((k) => k.timestamp),
    FRAME_TARGET_OPTIONS
  );
  const keystrokeSides: (HandSide | null)[] = unanalyzedData.keystrokes.map(
    (k) => expectedHandForKeystroke(layout, k.code)
  );

  if (!unanalyzedData.blob) {
    session.loadKeystrokes(unanalyzedData.keystrokes);
    onComplete({ ...JSON.parse(session.exportSession()), ...offsetField });
    return { cancel: () => {} };
  }

  session.startSession();

  const capturedFrames: ReplayFrame[] = [];
  let cancelled = false;
  let failed = false;
  let completed = false;
  let pendingFrames = 0;
  let frameCounter = 0;
  let isFinalized = false;
  let finalizeRetryCount = 0;
  let frameSource: VideoFrameSource | null = null;
  let finalizeTimer: number | null = null;
  // 解析用の SET_OPTIONS が成功したときだけ切り出しを使う。
  let cropActive = false;
  // Restoring depends on the request, not on the reply: a cancel or timeout can come first.
  let optionsRequested = false;
  // 自分の切替要求。共有ワーカーには前の run の応答も届く。
  let optionsRequestId: string | null = null;
  let optionsTimer: number | null = null;
  const frameWork = new Map<number, FrameWork>();
  let settledTargets = 0;
  let timedTargets = 0;
  let timedInferenceMs = 0;
  // Keystrokes whose frame was actually analyzed (a frame without hands counts).
  const processedKeystrokes = new Set<number>();
  let settleOptions: ((ok: boolean) => void) | null = null;

  const closePendingBitmaps = () => {
    for (const pending of pendingCrops.values()) pending.otherBitmap?.close();
    pendingCrops.clear();
  };

  // 解析中だけ切り替えているので、realtime feedback 用に戻す。
  const restoreWorkerOptions = () => {
    cropActive = false;
    if (!optionsRequested) return;
    optionsRequested = false;
    const request: SetOptionsRequest = {
      type: 'SET_OPTIONS',
      ...DEFAULT_WORKER_OPTIONS,
      requestId: createSetOptionsRequestId(),
    };
    worker.postMessage(request);
  };

  const clearOptionsWait = () => {
    if (optionsTimer !== null) {
      window.clearTimeout(optionsTimer);
      optionsTimer = null;
    }
    settleOptions = null;
  };

  const cleanup = () => {
    worker.removeEventListener('message', handleWorkerMessage);
    clearOptionsWait();
    frameSource?.cancel();
    frameSource = null;
    if (finalizeTimer !== null) {
      window.clearTimeout(finalizeTimer);
      finalizeTimer = null;
    }
    closePendingBitmaps();
    frameWork.clear();
    restoreWorkerOptions();
  };

  const fail = (error: unknown) => {
    if (cancelled || failed || completed) return;
    failed = true;
    console.error('[Analysis] Offline analysis failed:', error);
    cleanup();
    profiler.report('offline analysis (failed)');
    onError(error instanceof Error ? error : new Error(String(error)));
  };

  const finalize = () => {
    if (cancelled || failed || isFinalized) return;

    if (pendingFrames > 0 && finalizeRetryCount < FINALIZE_MAX_RETRIES) {
      finalizeRetryCount++;
      console.log(
        `[Analysis] Finalizing queued. Waiting for ${pendingFrames} pending frames to resolve... ` +
        `(retry ${finalizeRetryCount}/${FINALIZE_MAX_RETRIES})`
      );
      finalizeTimer = window.setTimeout(finalize, FINALIZE_RETRY_DELAY_MS);
      return;
    }

    if (pendingFrames > 0) {
      console.warn(`[Analysis] Timed out waiting for ${pendingFrames} pending frames. Proceeding with available data.`);
    }

    isFinalized = true;
    cleanup();

    const targetStats = frameTargets.finish();
    profiler.count('targets.total', targetStats.total);
    profiler.count('targets.captured', targetStats.captured);
    profiler.count('targets.late', targetStats.late);
    profiler.count('targets.abandoned', targetStats.abandoned);
    profiler.count('targets.unreached', targetStats.unreached);

    onProgress({ status: 'finalizing' });
    console.log(
      `[Analysis] Frame processing complete. Analyzed frames: ${frameCounter}. ` +
      `Keystroke targets: ${targetStats.captured}/${targetStats.total} captured, ` +
      `${targetStats.late} late, ${targetStats.abandoned} abandoned, ${targetStats.unreached} unreached. ` +
      'Exporting session JSON...'
    );

    let parsed: SessionData;
    try {
      session.loadKeystrokes(unanalyzedData.keystrokes);
      // exportSession は打鍵 ↔ フレームの対応付け (findNearestFrame) と
      // 指判定・JSON 化をまとめて行うため、集計コストはここに現れる。
      const exported = profiler.measure('finalize.exportSession', () => session.exportSession());
      parsed = profiler.measure('finalize.parseJson', () => JSON.parse(exported));
    } catch (error) {
      fail(error);
      return;
    }
    profiler.count('session.loggedFrames', session.getFrames().length);
    profiler.report('offline analysis');
    onReplayCapture?.({
      version: 1,
      provenance: 'recorded',
      description: 'recorded capture (add camera angle, lighting and keyboard)',
      layout,
      homography: unanalyzedData.homography,
      calibrationCameraSize: unanalyzedData.calibrationCameraSize,
      frameSize: { width: canvas.width, height: canvas.height },
      isMirrored: mirror,
      ...offsetField,
      frames: capturedFrames,
      keystrokes: unanalyzedData.keystrokes.map(({ timestamp, key, code }) => ({ timestamp, key, code })),
      labels: null,
    });
    completed = true;
    onComplete({
      ...parsed,
      ...offsetField,
      analysisCoverage: {
        totalKeystrokes: unanalyzedData.keystrokes.length,
        processedKeystrokes: processedKeystrokes.size,
      },
    });
  };

  const sentKey = (timestamp: number, region: string) => `${timestamp}|${region}`;

  const recordRoundTrip = (timestamp: number, region: string, detectMs: number) => {
    if (!profiler.enabled) return;
    const key = sentKey(timestamp, region);
    const sentAt = frameSentAt.get(key);
    frameSentAt.delete(key);
    if (sentAt === undefined) return;

    const roundTripMs = performance.now() - sentAt;
    profiler.add('transfer.roundTrip', roundTripMs);
    // 往復時間から推論そのものを引いた残り = ImageBitmap 転送 + ワーカーのキュー待ち。
    profiler.add('transfer.queueAndCopy', Math.max(0, roundTripMs - detectMs));
  };

  const postDetect = (image: ImageBitmap, timestamp: number, region: string) => {
    pendingFrames++;
    const request: DetectRequest = { type: 'DETECT', image, timestamp, requestId: region };
    if (profiler.enabled) frameSentAt.set(sentKey(timestamp, region), performance.now());
    const work = frameWork.get(timestamp);
    if (work) work.sentAt = performance.now();
    profiler.measure('transfer.postMessage', () => worker.postMessage(request, [image]));
  };

  const remainingMs = (): number | null => {
    const { abandoned } = frameTargets.stats();
    return estimateRemainingMs({
      videoDurationSec: video.duration,
      recordingDurationMs: unanalyzedData.recordingDurationMs,
      currentTimeSec: video.currentTime,
      playbackRate: ANALYSIS_PLAYBACK_RATE,
      remainingTargets: Math.max(0, frameTargets.targetCount() - abandoned - settledTargets),
      inferenceMs: timedInferenceMs,
      timedTargets,
    });
  };

  /** The frame needs no more inference. `analyzed` is false after an error. */
  const settleFrame = (timestamp: number, analyzed: boolean) => {
    const work = frameWork.get(timestamp);
    if (!work) return;
    frameWork.delete(timestamp);
    settledTargets += work.targets;
    if (analyzed) {
      for (const index of work.keystrokeIndices) processedKeystrokes.add(index);
      timedTargets += work.targets;
      timedInferenceMs += work.inferenceMs;
    }
    onProgress({ remainingMs: remainingMs() });
  };

  const recordFrame = (hands: HandData[], videoMs: number) => {
    const timestamp = videoMs + videoOriginOffsetMs;
    profiler.measure('postprocess.processFrame', () => {
      session.processFrame(hands, timestamp, canvas.width, canvas.height, mirror);
    });
    if (onReplayCapture) capturedFrames.push({ timestamp, hands });
  };

  /**
   * 期待する手の検出結果だけでは、このフレームが担う打鍵のどれかの判定を確定できないか。
   * 確定できなければ逆の手で打った可能性があるので、もう片方の側も推論する。
   */
  const hasExpectedHandMiss = (hands: HandData[], keystrokeIndices: number[]): boolean => {
    const { mappedTips } = session.mapHandsToTips(hands, canvas.width, canvas.height, mirror);
    return keystrokeIndices.some((index) => {
      const keystroke = unanalyzedData.keystrokes[index];
      if (!keystroke) return false;
      return needsOtherHandInference(layout, keystroke.code, mappedTips, EXPECTED_HAND_CROP.otherHandFallback);
    });
  };

  // 推論キューが空いた。'wait' で止めていれば再生を再開する。
  const releaseSlot = () => {
    pendingFrames--;
    frameSource?.resume();
  };

  const handleWorkerMessage = (event: MessageEvent<WorkerResponse>) => {
    // 遅れて届いたホーム位置チェックやリアルタイム解析の応答。解析のフレームではないので枠も返さない。
    if (
      (event.data.type === 'DETECT_RESULT' || event.data.type === 'DETECT_ERROR') &&
      (isHomeCheckRequestId(event.data.requestId) || isRealtimeRequestId(event.data.requestId))
    ) {
      return;
    }

    if (event.data.type === 'DETECT_RESULT') {
      releaseSlot();
      const { results, timestamp, profile, requestId } = event.data;
      const region = requestId ?? REGION_FULL;

      frameCounter++;
      if (frameCounter % 30 === 0) {
        console.log(`[Analysis] Processed ${frameCounter} frames. Queue: ${pendingFrames}`);
      }

      if (profile) {
        profiler.add('inference.detectForVideo', profile.detectMs);
        profiler.note('mediapipe.delegate', profile.delegate);
        profiler.count(`inference.mode.${profile.runningMode}`);
      }
      profiler.count('frames.inferred');
      const work = frameWork.get(timestamp);
      if (work) work.inferenceMs += profile?.detectMs ?? performance.now() - work.sentAt;
      recordRoundTrip(timestamp, region, profile?.detectMs ?? 0);

      let hands = profiler.measure('postprocess.mapResults', () => (
        results.landmarks.length > 0 ? mapMediaPipeResults(results) : []
      ));
      const pending = pendingCrops.get(timestamp);
      const rect = pending?.rects[region];
      if (rect) hands = uncropHands(hands, rect, canvas.width, canvas.height);

      if (pending && region === REGION_EXPECTED) {
        const missed = hasExpectedHandMiss(hands, pending.keystrokeIndices);
        if (missed && pending.otherBitmap) {
          profiler.count('inference.fallbackToOtherHand');
          pending.expectedHands = hands;
          const other = pending.otherBitmap;
          pending.otherBitmap = null;
          postDetect(other, timestamp, REGION_OTHER);
          return;
        }
        if (missed) {
          profiler.count(
            EXPECTED_HAND_CROP.fallbackToOtherHand
              ? 'inference.fallbackUnavailable'
              : 'targets.missedExpectedHand'
          );
        }
        pending.otherBitmap?.close();
        pendingCrops.delete(timestamp);
        recordFrame(hands, timestamp);
        settleFrame(timestamp, true);
        return;
      }

      if (pending && region === REGION_OTHER) {
        recordFrame([...(pending.expectedHands ?? []), ...hands], timestamp);
        pendingCrops.delete(timestamp);
        settleFrame(timestamp, true);
        return;
      }

      pendingCrops.delete(timestamp);
      recordFrame(hands, timestamp);
      settleFrame(timestamp, true);
    } else if (event.data.type === 'DETECT_ERROR') {
      releaseSlot();
      profiler.count('frames.workerErrors');
      const { timestamp, requestId } = event.data;
      if (typeof timestamp === 'number') {
        frameSentAt.delete(sentKey(timestamp, requestId ?? REGION_FULL));
        const pending = pendingCrops.get(timestamp);
        if (pending) {
          pending.otherBitmap?.close();
          pendingCrops.delete(timestamp);
        }
        settleFrame(timestamp, false);
      }
      console.error('[Analysis] Worker detection frame error:', event.data.error);
    } else if (event.data.type === 'SET_OPTIONS_RESULT' && event.data.requestId === optionsRequestId) {
      if (!event.data.ok) {
        console.warn('[Analysis] Hand tracker option change failed:', event.data.error);
      }
      settleOptions?.(event.data.ok);
      clearOptionsWait();
    }
  };

  /** このフレームで切り出す領域。期待する手が一意に決まらなければフレーム全体。 */
  const regionsFor = (timestampMs: number, keystrokeIndices: number[]): CaptureRegion[] => {
    const sides = keystrokeIndices.map((index) => keystrokeSides[index] ?? null);
    const side = sides[0];
    const unanimous = side !== null && sides.every((s) => s === side);
    if (!cropActive || !unanimous) {
      profiler.count('frames.fullFrame');
      return [{ id: REGION_FULL }];
    }

    const { widthRatio, fallbackToOtherHand } = EXPECTED_HAND_CROP;
    const expectedRect = cropRectForHand(side, mirror, canvas.width, canvas.height, widthRatio);
    const rects: Partial<Record<string, CropRect>> = { [REGION_EXPECTED]: expectedRect };
    const regions: CaptureRegion[] = [{ id: REGION_EXPECTED, rect: expectedRect }];
    if (fallbackToOtherHand) {
      const otherRect = cropRectForHand(otherHand(side), mirror, canvas.width, canvas.height, widthRatio);
      rects[REGION_OTHER] = otherRect;
      regions.push({ id: REGION_OTHER, rect: otherRect });
    }

    pendingCrops.set(timestampMs, { keystrokeIndices, rects, otherBitmap: null, expectedHands: null });
    profiler.count('frames.cropped');
    return regions;
  };

  worker.addEventListener('message', handleWorkerMessage);

  frameSource = createVideoFrameSource({
    blob: unanalyzedData.blob,
    video,
    canvas,
    playbackRate: ANALYSIS_PLAYBACK_RATE,
    expectedDurationSeconds: unanalyzedData.recordingDurationMs
      ? unanalyzedData.recordingDurationMs / 1000
      : undefined,
    decideFrame: (timestampMs): FrameDecision => {
      const sessionMs = timestampMs + videoOriginOffsetMs;
      if (!frameTargets.wants(sessionMs)) return 'skip';
      if (pendingFrames >= MAX_PENDING_FRAMES) return 'wait';
      // capture を返した時点で確定させる。onFrame (createImageBitmap 後) まで待つと、
      // その間に次のフレームが来て同じ目標を二重に取ってしまう。
      const capturedBefore = frameTargets.stats().captured;
      const keystrokeIndices = frameTargets.markCaptured(sessionMs);
      frameWork.set(timestampMs, {
        keystrokeIndices,
        targets: frameTargets.stats().captured - capturedBefore,
        inferenceMs: 0,
        sentAt: performance.now(),
      });
      return { action: 'capture', regions: regionsFor(timestampMs, keystrokeIndices) };
    },
    onFrame: (image, timestamp, regionId) => {
      if (regionId === REGION_OTHER) {
        // フォールバック用。期待する手の結果が出るまで手元に置く。
        const pending = pendingCrops.get(timestamp);
        if (pending) pending.otherBitmap = image;
        else image.close();
        return;
      }
      postDetect(image, timestamp, regionId);
    },
    onProgress: (progress) => onProgress({ progress, remainingMs: remainingMs() }),
    onInterrupted: () => onProgress({ status: 'paused' }),
    onResumed: () => onProgress({ status: 'analyzing' }),
    onLoaded: (width, height, duration) => {
      console.log(
        `[Analysis] Video metadata loaded. Resolution: ${width}x${height}, Duration: ${duration.toFixed(2)}s`
      );
      profiler.note('video.resolution', `${width}x${height}`);
      profiler.note('video.durationSec', Number(duration.toFixed(2)));
      onProgress({ status: 'analyzing' });
    },
    onEnded: () => {
      console.log('[Analysis] Video ended event fired. Finalizing...');
      finalize();
    },
    onError: fail,
    profiler,
  });

  profiler.note(
    'session.durationSec',
    unanalyzedData.recordingDurationMs
      ? Number((unanalyzedData.recordingDurationMs / 1000).toFixed(2))
      : 'unknown'
  );
  profiler.note('session.keystrokes', unanalyzedData.keystrokes.length);
  profiler.note('analysis.playbackRate', ANALYSIS_PLAYBACK_RATE);
  profiler.note('analysis.videoOriginOffsetMs', measuredOffsetMs ?? 'unmeasured');
  profiler.note('analysis.maxPendingFrames', MAX_PENDING_FRAMES);
  profiler.note('analysis.frameTargetOffsetsMs', FRAME_TARGET_OPTIONS.offsetsMs.join(','));
  profiler.note('analysis.frameTargets', frameTargets.targetCount());
  profiler.note(
    'video.frameCallback',
    'requestVideoFrameCallback' in video ? 'requestVideoFrameCallback' : 'requestAnimationFrame'
  );

  const startFrameSource = () => {
    if (!cancelled) frameSource?.start();
  };

  onProgress({ status: 'preparing' });
  // 切り出し推論は numHands: 1 が前提。切替に失敗したら従来どおりフレーム全体を推論する。
  // 切り出しが無効でも、間引いたフレーム間を追跡しないよう IMAGE モードには切り替える。
  new Promise<boolean>((resolve) => {
    settleOptions = resolve;
    optionsRequested = true;
    optionsRequestId = createSetOptionsRequestId();
    worker.postMessage({
      type: 'SET_OPTIONS',
      ...ANALYSIS_WORKER_OPTIONS,
      // 切り出さないときは全体を推論するので、両手のままにする。
      numHands: EXPECTED_HAND_CROP.enabled
        ? ANALYSIS_WORKER_OPTIONS.numHands
        : DEFAULT_WORKER_OPTIONS.numHands,
      requestId: optionsRequestId,
    } satisfies SetOptionsRequest);
    optionsTimer = window.setTimeout(() => {
      optionsTimer = null;
      if (settleOptions === resolve) {
        settleOptions = null;
        resolve(false);
      }
    }, EXPECTED_HAND_CROP.setOptionsTimeoutMs);
  }).then((ok) => {
    cropActive = EXPECTED_HAND_CROP.enabled && ok;
    if (!ok) {
      console.warn('[Analysis] Could not switch the hand tracker to IMAGE mode; analysing full frames.');
    }
    let cropNote = 'disabled';
    if (EXPECTED_HAND_CROP.enabled) {
      cropNote = ok
        ? `on (width ${EXPECTED_HAND_CROP.widthRatio}, fallback ${EXPECTED_HAND_CROP.fallbackToOtherHand})`
        : 'off (option change failed)';
    }
    profiler.note('analysis.expectedHandCrop', cropNote);
    startFrameSource();
  });

  return {
    cancel: () => {
      cancelled = true;
      cleanup();
    }
  };
}
