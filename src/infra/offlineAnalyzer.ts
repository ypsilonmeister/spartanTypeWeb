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
import { approachCandidates } from '../domain/fingerAnalysis';
import { estimateRemainingMs } from '../domain/analysisEta';
import type { KeyboardLayout } from '../types/kle';
import type { ReplayApproachFrame, ReplayFixture, ReplayFrame } from '../types/replay';
import type { HandData, HandSide, SessionData, UnanalyzedSessionData } from '../types/session';
import { mapMediaPipeResults } from '../utils/mediapipeUtils';
import {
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
  /** 通常時 (realtime feedback と共有) の numHands。解析後に戻す。 */
  defaultNumHands: 2,
  /** SET_OPTIONS の応答をこれだけ待って来なければ切り出しを諦めて全体推論に落ちる。 */
  setOptionsTimeoutMs: 5000,
};

const REGION_FULL = 'full';
const REGION_EXPECTED = 'expected';
const REGION_OTHER = 'other';
/** 打鍵前フレーム (Q) の全体画像の領域 id。推論には使うときに切り出す・複製する。 */
const REGION_APPROACH = 'approach';
const APPROACH_REQUEST_PREFIX = 'approach:';
/**
 * 接近量に使うフレーム Q: keydown の 100ms 前以降で最初のフレーム。録画のフレーム間隔が
 * 100ms 以下なら押下フレーム P とは必ず別になる。押下側の選択・統計・ETA には混ぜない。
 */
const APPROACH_TARGET_OPTIONS: FrameTargetSelectorOptions = {
  ...DEFAULT_FRAME_TARGET_OPTIONS,
  offsetsMs: [-100],
};

/** 切り出したフレーム 1 枚ぶんの進行状態 (動画時刻で引く)。 */
interface PendingCrop {
  keystrokeIndices: number[];
  rects: Partial<Record<string, CropRect>>;
  /** フォールバック用に保持している、もう片方の側の画像。 */
  otherBitmap: ImageBitmap | null;
  /** フォールバック中に保持している、期待する手の検出結果。 */
  expectedHands: HandData[] | null;
}

export type OfflineAnalysisStatus = 'preparing' | 'analyzing' | 'finalizing';

export interface OfflineAnalysisProgress {
  progress?: number;
  status?: OfflineAnalysisStatus;
  /** null while there is not enough data for an estimate. */
  remainingMs?: number | null;
}

/** 保持している Q の画像。使う打鍵がなく、切り出し中でもなくなったら閉じる。 */
interface ApproachImage {
  qMs: number;
  bitmap: ImageBitmap | null;
  users: Set<number>;
  cropsInFlight: number;
  released: boolean;
}

/** 接近量の推論 1 回ぶん (Q の 1 領域)。 */
interface ApproachJob {
  requestId: string;
  pMs: number;
  image: ApproachImage;
  region: 'left' | 'right' | 'full';
  rect?: CropRect;
  keystrokeIndices: number[];
}

/** 押下フレーム P 1 枚ぶんの作業 (動画時刻で引く)。 */
interface PressWork {
  keystrokeIndices: number[];
  /** P の最終結果 (逆の手を含む)。 */
  pressHands: HandData[];
  /** 未実行の接近量推論。1 件ずつ順に実行する。 */
  queue: ApproachJob[];
  /** 打鍵ごとの Q の時刻と、集まった手。 */
  approaches: Map<number, { qMs: number; hands: HandData[]; inferred: boolean }>;
}

/** Inference bookkeeping of one captured frame, for the ETA. */
interface FrameWork {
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
  const pressWorks = new Map<number, PressWork>();
  /** 推論枠を持っている P。最初の推論を送ってから片付くまで 1 枠。 */
  const heldSlots = new Set<number>();
  const approachImages = new Map<number, ApproachImage>();
  const approachImageByKeystroke = new Map<number, ApproachImage>();
  const approachJobs = new Map<string, ApproachJob>();
  const pressAssigned = new Set<number>();

  const session = new TypingSession(
    layout,
    unanalyzedData.homography,
    unanalyzedData.calibrationCameraSize,
    unanalyzedData.calibrationQuality
  );

  // 打鍵時刻はセッション開始が 0、動画時刻は録画の先頭が 0 で、原点が違う。
  // 保存・比較はすべてセッション時刻で行い、変換はこのファイルで一度だけする:
  //   sessionMs = videoMs + videoOriginOffsetMs
  // 動画時刻のままのもの (pendingCrops / frameSentAt / worker / onFrame) は識別キーで、
  // MediaPipe の VIDEO モードは単調増加も要求する。未計測は 0 として扱う。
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
  const approachTargets = createFrameTargetSelector(
    unanalyzedData.keystrokes.map((k) => k.timestamp),
    APPROACH_TARGET_OPTIONS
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
  const capturedApproaches: ReplayApproachFrame[] = [];
  let cancelled = false;
  let failed = false;
  let completed = false;
  let pendingFrames = 0;
  let frameCounter = 0;
  let isFinalized = false;
  let finalizeRetryCount = 0;
  let frameSource: VideoFrameSource | null = null;
  let finalizeTimer: number | null = null;
  // SET_OPTIONS(numHands: 1) が成功したときだけ切り出しを使う。
  let cropActive = false;
  // Restoring depends on the request, not on the reply: a cancel or timeout can come first.
  let oneHandRequested = false;
  let optionsTimer: number | null = null;
  const frameWork = new Map<number, FrameWork>();
  let settledTargets = 0;
  let timedTargets = 0;
  let timedInferenceMs = 0;
  let settleOptions: ((ok: boolean) => void) | null = null;

  const closeIfUnused = (image: ApproachImage) => {
    if (image.users.size > 0 || image.cropsInFlight > 0) return;
    image.bitmap?.close();
    image.bitmap = null;
    approachImages.delete(image.qMs);
  };

  const dropApproachUser = (keystrokeIndex: number) => {
    const image = approachImageByKeystroke.get(keystrokeIndex);
    if (!image) return;
    approachImageByKeystroke.delete(keystrokeIndex);
    image.users.delete(keystrokeIndex);
    closeIfUnused(image);
  };

  const releaseApproaches = () => {
    for (const image of approachImages.values()) {
      image.released = true;
      image.users.clear();
      closeIfUnused(image);
    }
    approachImageByKeystroke.clear();
    approachJobs.clear();
    pressWorks.clear();
    heldSlots.clear();
  };

  const closePendingBitmaps = () => {
    for (const pending of pendingCrops.values()) pending.otherBitmap?.close();
    pendingCrops.clear();
  };

  // 解析中だけ numHands: 1 にしているので、realtime feedback 用に戻す。
  const restoreWorkerOptions = () => {
    cropActive = false;
    if (!oneHandRequested) return;
    oneHandRequested = false;
    const request: SetOptionsRequest = {
      type: 'SET_OPTIONS',
      numHands: EXPECTED_HAND_CROP.defaultNumHands,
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
    releaseApproaches();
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
      calibrationQuality: unanalyzedData.calibrationQuality,
      approachFrames: capturedApproaches,
      keystrokes: unanalyzedData.keystrokes.map(({ timestamp, key, code }) => ({ timestamp, key, code })),
      labels: null,
    });
    completed = true;
    onComplete({ ...parsed, ...offsetField });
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

  /** pressMs は推論時間と推論枠を持つ P の時刻。接近量では timestamp (Q) と異なる。 */
  const postDetect = (image: ImageBitmap, timestamp: number, region: string, pressMs = timestamp) => {
    if (!heldSlots.has(pressMs)) {
      heldSlots.add(pressMs);
      pendingFrames++;
    }
    const request: DetectRequest = { type: 'DETECT', image, timestamp, requestId: region };
    if (profiler.enabled) frameSentAt.set(sentKey(timestamp, region), performance.now());
    const work = frameWork.get(pressMs);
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

  /** The frame needs no more inference. `timed` is false after an error. */
  const settleFrame = (timestamp: number, timed: boolean) => {
    const work = frameWork.get(timestamp);
    if (!work) return;
    frameWork.delete(timestamp);
    settledTargets += work.targets;
    if (timed) {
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

  /**
   * P が片付いた。保持画像を手放し、枠を返して、'wait' で止めていれば再生を再開する。
   * resume() は同期的に次のフレームを取るので、P の状態を片付けてから呼ぶ。
   */
  const finishPress = (pressMs: number, timed: boolean) => {
    const work = pressWorks.get(pressMs);
    pressWorks.delete(pressMs);
    work?.keystrokeIndices.forEach(dropApproachUser);
    settleFrame(pressMs, timed);
    if (heldSlots.delete(pressMs)) {
      pendingFrames--;
      frameSource?.resume();
    }
  };

  const recordApproaches = (pressMs: number, work: PressWork) => {
    for (const [keystrokeIndex, approach] of work.approaches) {
      if (!approach.inferred) continue;
      const record = {
        keystrokeIndex,
        hands: approach.hands,
        timestamp: approach.qMs + videoOriginOffsetMs,
        pressTimestamp: pressMs + videoOriginOffsetMs,
      };
      session.recordApproach({
        ...record,
        pressHands: work.pressHands,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        mirror,
      });
      if (onReplayCapture) capturedApproaches.push(record);
    }
  };

  /** 次の接近量推論を送る。残っていなければ P を片付ける。 */
  const runNextApproach = (pressMs: number) => {
    const work = pressWorks.get(pressMs);
    if (!work) return;
    const job = work.queue.shift();
    if (!job) {
      recordApproaches(pressMs, work);
      finishPress(pressMs, true);
      return;
    }

    const { image, rect } = job;
    const skip = (error: unknown) => {
      profiler.count('approach.failed');
      console.warn('[Analysis] Approach frame could not be prepared:', error);
      runNextApproach(pressMs);
    };
    if (!image.bitmap) {
      skip('the image is gone');
      return;
    }

    image.cropsInFlight++;
    // 全体を推論するときも複製を送る。postMessage の転送で元の画像が使えなくなるため。
    const prepared = rect
      ? createImageBitmap(image.bitmap, rect.x, rect.y, rect.width, rect.height)
      : createImageBitmap(image.bitmap);
    prepared.then(
      (crop) => {
        image.cropsInFlight--;
        if (image.released) closeIfUnused(image);
        // cancel / 失敗 / 完了のあとにできた画像は送らない。
        if (pressWorks.get(pressMs) !== work) {
          crop.close();
          closeIfUnused(image);
          return;
        }
        approachJobs.set(job.requestId, job);
        postDetect(crop, image.qMs, job.requestId, pressMs);
      },
      (error) => {
        image.cropsInFlight--;
        closeIfUnused(image);
        if (pressWorks.get(pressMs) === work) skip(error);
      }
    );
  };

  /** この打鍵に接近量推論を積む。同じ (Q, 領域) は 1 回にまとめる。 */
  const planApproaches = (pressMs: number, work: PressWork) => {
    const { mappedTips } = session.mapHandsToTips(work.pressHands, canvas.width, canvas.height, mirror);
    const jobs = new Map<string, ApproachJob>();
    for (const index of work.keystrokeIndices) {
      const keystroke = unanalyzedData.keystrokes[index];
      if (!keystroke) continue;
      const candidates = approachCandidates(
        layout,
        keystroke.code,
        mappedTips,
        unanalyzedData.calibrationQuality?.rmsResidualU
      );
      // 記録時は定数を録り直しなしで調整できるよう、全打鍵の Q を両手とも推論する。
      // 判定が接近量を見るのは曖昧な打鍵だけなので、結果は通常時と変わらない。
      if (!candidates && !onReplayCapture) continue;
      if (candidates) profiler.count('approach.needed');

      const image = approachImageByKeystroke.get(index);
      if (!image?.bitmap) {
        profiler.count('approach.unavailable');
        continue;
      }
      const fingers = onReplayCapture || !candidates
        ? ['Left', 'Right']
        : [candidates.expected, candidates.other];
      const sides = new Set<HandSide>(fingers.map((f) => (f.startsWith('Left') ? 'Left' : 'Right')));
      const regions: Pick<ApproachJob, 'region' | 'rect'>[] = cropActive
        ? [...sides].map((side) => ({
            region: side === 'Left' ? 'left' : 'right',
            rect: cropRectForHand(side, mirror, canvas.width, canvas.height, EXPECTED_HAND_CROP.widthRatio),
          }))
        : [{ region: 'full' }];

      work.approaches.set(index, { qMs: image.qMs, hands: [], inferred: false });
      for (const { region, rect } of regions) {
        const requestId = `${APPROACH_REQUEST_PREFIX}${pressMs}:${image.qMs}:${region}`;
        const job = jobs.get(requestId) ??
          { requestId, pMs: pressMs, image, region, rect, keystrokeIndices: [] };
        job.keystrokeIndices.push(index);
        jobs.set(requestId, job);
      }
    }
    work.queue = [...jobs.values()];
  };

  /** P の手がそろった。記録してから、必要なら接近量を推論する。 */
  const completePress = (hands: HandData[], pressMs: number) => {
    recordFrame(hands, pressMs);
    const work = pressWorks.get(pressMs);
    if (!work) {
      finishPress(pressMs, true);
      return;
    }
    work.pressHands = hands;
    planApproaches(pressMs, work);
    runNextApproach(pressMs);
  };

  const handleApproachReply = (message: Extract<WorkerResponse, { type: 'DETECT_RESULT' | 'DETECT_ERROR' }>) => {
    const job = approachJobs.get(message.requestId ?? '');
    // 中断した解析の遅い応答。枠も動かさない。
    if (!job) return;
    approachJobs.delete(job.requestId);
    const work = pressWorks.get(job.pMs);
    const qMs = job.image.qMs;

    if (message.type === 'DETECT_ERROR') {
      profiler.count('approach.failed');
      frameSentAt.delete(sentKey(qMs, job.requestId));
      console.warn('[Analysis] Approach detection error:', message.error);
    } else {
      const { results, profile } = message;
      if (profile) profiler.add('inference.detectForVideo', profile.detectMs);
      profiler.count('approach.inferred');
      const timing = frameWork.get(job.pMs);
      if (timing) timing.inferenceMs += profile?.detectMs ?? performance.now() - timing.sentAt;
      recordRoundTrip(qMs, job.requestId, profile?.detectMs ?? 0);

      let hands = results.landmarks.length > 0 ? mapMediaPipeResults(results) : [];
      if (job.rect) hands = uncropHands(hands, job.rect, canvas.width, canvas.height);
      for (const index of job.keystrokeIndices) {
        const approach = work?.approaches.get(index);
        if (!approach) continue;
        approach.hands.push(...hands);
        approach.inferred = true;
      }
    }
    runNextApproach(job.pMs);
  };

  const handleWorkerMessage = (event: MessageEvent<WorkerResponse>) => {
    // 遅れて届いたホーム位置チェックやリアルタイム解析の応答。解析のフレームではないので枠も返さない。
    if (
      (event.data.type === 'DETECT_RESULT' || event.data.type === 'DETECT_ERROR') &&
      (isHomeCheckRequestId(event.data.requestId) || isRealtimeRequestId(event.data.requestId))
    ) {
      return;
    }

    // 接近量の応答は時刻で引く前に分ける。Q の時刻は別の打鍵の P の時刻と一致しうる。
    if (
      (event.data.type === 'DETECT_RESULT' || event.data.type === 'DETECT_ERROR') &&
      event.data.requestId?.startsWith(APPROACH_REQUEST_PREFIX)
    ) {
      handleApproachReply(event.data);
      return;
    }

    if (event.data.type === 'DETECT_RESULT') {
      const { results, timestamp, profile, requestId } = event.data;
      const region = requestId ?? REGION_FULL;

      frameCounter++;
      if (frameCounter % 30 === 0) {
        console.log(`[Analysis] Processed ${frameCounter} frames. Queue: ${pendingFrames}`);
      }

      if (profile) {
        profiler.add('inference.detectForVideo', profile.detectMs);
        profiler.note('mediapipe.delegate', profile.delegate);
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
        completePress(hands, timestamp);
        return;
      }

      if (pending && region === REGION_OTHER) {
        pendingCrops.delete(timestamp);
        completePress([...(pending.expectedHands ?? []), ...hands], timestamp);
        return;
      }

      pendingCrops.delete(timestamp);
      completePress(hands, timestamp);
    } else if (event.data.type === 'DETECT_ERROR') {
      profiler.count('frames.workerErrors');
      const { timestamp, requestId } = event.data;
      if (typeof timestamp === 'number') {
        frameSentAt.delete(sentKey(timestamp, requestId ?? REGION_FULL));
        const pending = pendingCrops.get(timestamp);
        if (pending) {
          pending.otherBitmap?.close();
          pendingCrops.delete(timestamp);
        }
        finishPress(timestamp, false);
      }
      console.error('[Analysis] Worker detection frame error:', event.data.error);
    } else if (event.data.type === 'SET_OPTIONS_RESULT' && event.data.numHands === 1) {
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
      const wantsPress = frameTargets.wants(sessionMs);
      const wantsApproach = approachTargets.wants(sessionMs);
      // 枠が要るのは P だけ。待つときはどちらの selector も消費しない。
      if (wantsPress && pendingFrames >= MAX_PENDING_FRAMES) return 'wait';

      // このフレーム以前の打鍵はこれが P になるので、前のフレームがない。
      const approachIndices = wantsApproach
        ? approachTargets
            .markCaptured(sessionMs)
            .filter((i) => unanalyzedData.keystrokes[i].timestamp > sessionMs)
        : [];

      const regions: CaptureRegion[] = [];
      if (wantsPress) {
        // capture を返した時点で確定させる。onFrame (createImageBitmap 後) まで待つと、
        // その間に次のフレームが来て同じ目標を二重に取ってしまう。
        const capturedBefore = frameTargets.stats().captured;
        const keystrokeIndices = frameTargets.markCaptured(sessionMs);
        keystrokeIndices.forEach((i) => pressAssigned.add(i));
        frameWork.set(timestampMs, {
          targets: frameTargets.stats().captured - capturedBefore,
          inferenceMs: 0,
          sentAt: performance.now(),
        });
        pressWorks.set(timestampMs, {
          keystrokeIndices,
          pressHands: [],
          queue: [],
          approaches: new Map(),
        });
        regions.push(...regionsFor(timestampMs, keystrokeIndices));
      }

      if (approachIndices.length > 0) {
        const image: ApproachImage = {
          qMs: timestampMs,
          bitmap: null,
          users: new Set(approachIndices),
          cropsInFlight: 0,
          released: false,
        };
        approachImages.set(timestampMs, image);
        approachIndices.forEach((i) => approachImageByKeystroke.set(i, image));
        // 補助の画像なので、取得できなければ接近量なしで続ける (approach.unavailable)。
        regions.push({ id: REGION_APPROACH, optional: true });
      }

      // P が諦められた打鍵 (maxLagMs 超過) のぶんは手放す。
      for (const index of approachImageByKeystroke.keys()) {
        const late = sessionMs - unanalyzedData.keystrokes[index].timestamp;
        if (!pressAssigned.has(index) && late > APPROACH_TARGET_OPTIONS.maxLagMs) dropApproachUser(index);
      }

      return regions.length > 0 ? { action: 'capture', regions } : 'skip';
    },
    onFrame: (image, timestamp, regionId) => {
      if (regionId === REGION_APPROACH) {
        const kept = approachImages.get(timestamp);
        if (kept && !kept.released && kept.users.size > 0) kept.bitmap = image;
        else image.close();
        return;
      }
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
  profiler.note('analysis.approachOffsetsMs', APPROACH_TARGET_OPTIONS.offsetsMs.join(','));
  profiler.note('analysis.frameTargets', frameTargets.targetCount());
  profiler.note(
    'video.frameCallback',
    'requestVideoFrameCallback' in video ? 'requestVideoFrameCallback' : 'requestAnimationFrame'
  );

  const startFrameSource = () => {
    if (!cancelled) frameSource?.start();
  };

  if (EXPECTED_HAND_CROP.enabled) {
    onProgress({ status: 'preparing' });
    // 切り出し推論は numHands: 1 が前提。切替に失敗したら従来どおり全体を両手で推論する。
    new Promise<boolean>((resolve) => {
      settleOptions = resolve;
      oneHandRequested = true;
      worker.postMessage({ type: 'SET_OPTIONS', numHands: 1 } satisfies SetOptionsRequest);
      optionsTimer = window.setTimeout(() => {
        optionsTimer = null;
        if (settleOptions === resolve) {
          settleOptions = null;
          resolve(false);
        }
      }, EXPECTED_HAND_CROP.setOptionsTimeoutMs);
    }).then((ok) => {
      cropActive = ok;
      if (!ok) {
        console.warn('[Analysis] Could not switch the hand tracker to numHands=1; analysing full frames.');
      }
      profiler.note(
        'analysis.expectedHandCrop',
        ok
          ? `on (width ${EXPECTED_HAND_CROP.widthRatio}, fallback ${EXPECTED_HAND_CROP.fallbackToOtherHand})`
          : 'off (option change failed)'
      );
      startFrameSource();
    });
  } else {
    profiler.note('analysis.expectedHandCrop', 'disabled');
    startFrameSource();
  }

  return {
    cancel: () => {
      cancelled = true;
      cleanup();
    }
  };
}
