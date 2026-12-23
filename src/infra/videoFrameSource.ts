import { noopAnalysisProfiler, type AnalysisProfiler } from './analysisProfiler';
import type { CropRect } from '../domain/frameCrop';

type VideoWithCallback = HTMLVideoElement & {
  requestVideoFrameCallback: (callback: () => void) => number;
};

/**
 * 1 フレームから切り出す領域。rect が無ければフレーム全体。
 * 呼び出し側は id で「どの領域の ImageBitmap か」を受け取る。
 */
export interface CaptureRegion {
  id: string;
  rect?: CropRect;
}

/**
 * 提示されたフレームをどう扱うか。
 * - capture: 指定した領域ごとに ImageBitmap 化して onFrame へ渡す
 * - skip:    何もしない (推論対象ではない)
 * - wait:    推論したいがキューが埋まっている。フレームを捨てずに再生を止め、
 *            resume() が呼ばれたら同じフレームを評価し直す
 */
export type FrameDecision =
  | 'skip'
  | 'wait'
  | { action: 'capture'; regions: CaptureRegion[] };

interface VideoFrameSourceOptions {
  blob: Blob;
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  playbackRate: number;
  expectedDurationSeconds?: number;
  /** 提示フレームの動画時刻 (ms) を受け取り、扱いを返す。 */
  decideFrame: (timestampMs: number) => FrameDecision;
  onFrame: (bitmap: ImageBitmap, timestampMs: number, regionId: string) => void;
  onProgress: (progress: number) => void;
  onLoaded: (width: number, height: number, duration: number) => void;
  onEnded: () => void;
  onError: (error: unknown) => void;
  /** 再生が中断した (タブ非表示や外部からの pause)。中断 1 回につき 1 度だけ呼ぶ。 */
  onInterrupted?: () => void;
  /** onInterrupted の後、再生が戻った。 */
  onResumed?: () => void;
  /** 計測用。VITE_ANALYSIS_PROFILE が無効なときは no-op が渡る。 */
  profiler?: AnalysisProfiler;
}

export interface VideoFrameSource {
  start: () => void;
  cancel: () => void;
  /** 'wait' で止めた再生を再開する。止まっていなければ何もしない。 */
  resume: () => void;
}

/** 有限の duration の末尾とみなす幅 (秒)。 */
const END_EPSILON_SECONDS = 0.05;
const RETRY_DELAY_MS = 500;
/** 再生位置が進まないまま再試行できる回数。 */
const MAX_RETRIES = 5;

export function calculatePlaybackProgress(
  currentTime: number,
  metadataDuration: number,
  expectedDurationSeconds?: number
): number {
  const duration = Number.isFinite(metadataDuration) && metadataDuration > 0
    ? metadataDuration
    : expectedDurationSeconds;

  if (!duration || duration <= 0) return 0;
  return Math.min(100, Math.max(0, (currentTime / duration) * 100));
}

export function createVideoFrameSource(options: VideoFrameSourceOptions): VideoFrameSource {
  const {
    blob,
    video,
    canvas,
    playbackRate,
    expectedDurationSeconds,
    decideFrame,
    onFrame,
    onProgress,
    onLoaded,
    onEnded,
    onError,
    onInterrupted,
    onResumed,
    profiler = noopAnalysisProfiler,
  } = options;

  // 'active' から 'ended' / 'failed' / 'cancelled' のどれかに 1 度だけ移る。
  let phase: 'active' | 'ended' | 'failed' | 'cancelled' = 'active';
  // handleLoadedData が済み、サイズと playbackRate が設定されている。
  let loaded = false;
  // 'wait' で自分から止めている間 true。外部からの pause と区別し、resume() が再開する。
  let pausedForBackpressure = false;
  let interrupted = false;
  // 現在の play() の番号。古い play() の結果は無視する。
  let playAttempt = 0;
  // フレームコールバックが 1 つ予約済み。pause をまたいで残るのでループの二重化を防ぐ。
  let frameRequested = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryCount = 0;
  let furthestTime = 0;
  let pauseStartedAt = 0;
  let lastProcessedTime = -1;
  // 計測専用。lastProcessedTime と違い「キャプチャできたか」に関係なく
  // 新しく提示されたフレームを 1 回だけ数えるために使う。
  let lastSeenTime = -1;
  const url = URL.createObjectURL(blob);

  const getDuration = () => (
    Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : expectedDurationSeconds
  );

  const reportProgress = () => {
    onProgress(calculatePlaybackProgress(
      video.currentTime,
      video.duration,
      expectedDurationSeconds
    ));
  };

  const isHidden = () => document.visibilityState === 'hidden';

  // expectedDurationSeconds は壁時計の推定値なので、終了判定には使わない。
  const isAtEnd = () => video.ended || (
    video.paused
    && Number.isFinite(video.duration)
    && video.duration > 0
    && video.currentTime >= video.duration - END_EPSILON_SECONDS
  );

  const requestNextFrame = () => {
    if (frameRequested) return;
    frameRequested = true;
    const callback = () => processVideoFrame();
    if ('requestVideoFrameCallback' in video) {
      (video as VideoWithCallback).requestVideoFrameCallback(callback);
    } else {
      requestAnimationFrame(callback);
    }
  };

  /** 領域 1 つぶんの ImageBitmap を作る。切り出しは video から直接、全体は canvas 経由。 */
  const bitmapForRegion = (region: CaptureRegion): Promise<ImageBitmap> => {
    if (region.rect) {
      const { x, y, width, height } = region.rect;
      return createImageBitmap(video, x, y, width, height);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return Promise.reject(new Error('Could not create analysis canvas context.'));
    }
    profiler.measure('decode.drawImage', () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    });
    return createImageBitmap(canvas);
  };

  const captureCurrentFrame = (regions: CaptureRegion[]) => {
    lastProcessedTime = video.currentTime;
    // 時刻はキャプチャを決めた時点で確定させる (createImageBitmap の解決を待つ間に
    // video.currentTime が進んでも、この ImageBitmap はこの時刻のフレーム)。
    const timestampMs = video.currentTime * 1000;

    profiler.count('frames.captured');
    for (const region of regions) {
      profiler.count('frames.capturedRegions');
      const endBitmapSpan = profiler.span('decode.createImageBitmap');
      bitmapForRegion(region)
        .then((bitmap) => {
          endBitmapSpan();
          if (phase !== 'active') {
            bitmap.close();
            return;
          }
          onFrame(bitmap, timestampMs, region.id);
        })
        .catch((error) => {
          endBitmapSpan();
          fail(error);
        });
    }
  };

  /**
   * 今 video に出ているフレームを 1 回評価する。
   * 戻り値 false = 'wait' で再生を止めたので、フレームループを継続しない。
   */
  const evaluateCurrentFrame = (): boolean => {
    const isNewlyPresentedFrame = video.currentTime !== lastSeenTime;
    if (isNewlyPresentedFrame) {
      lastSeenTime = video.currentTime;
      profiler.count('frames.presented');
    }

    if (video.currentTime === lastProcessedTime) return true;

    const decision = decideFrame(video.currentTime * 1000);
    if (decision === 'wait') {
      // 目標フレームなのに推論キューが埋まっている。捨てずに止めて待つ。
      // 再生を止めれば新しいフレームは提示されないので、ループもここで途切れる。
      pausedForBackpressure = true;
      pauseStartedAt = performance.now();
      playAttempt++;
      profiler.count('frames.waitedForSlot');
      video.pause();
      reportProgress();
      return false;
    }
    if (decision === 'skip') {
      if (isNewlyPresentedFrame) profiler.count('frames.skipped');
      return true;
    }
    captureCurrentFrame(decision.regions);
    return true;
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const reportInterrupted = () => {
    if (interrupted) return;
    interrupted = true;
    onInterrupted?.();
  };

  const reportResumed = () => {
    if (!interrupted) return;
    interrupted = false;
    onResumed?.();
  };

  /** 終了状態へ移る。すでに終了していれば false。 */
  const terminate = (next: 'ended' | 'failed' | 'cancelled'): boolean => {
    if (phase !== 'active') return false;
    phase = next;
    pausedForBackpressure = false;
    playAttempt++;
    clearRetryTimer();
    video.removeEventListener('loadeddata', handleLoadedData);
    video.removeEventListener('ended', finish);
    video.removeEventListener('pause', handlePaused);
    video.removeEventListener('error', handleError);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    return true;
  };

  const finish = () => {
    if (!terminate('ended')) return;
    onProgress(100);
    onEnded();
  };

  const fail = (error: unknown) => {
    if (!terminate('failed')) return;
    video.pause();
    onError(error);
  };

  const scheduleRetry = () => {
    if (retryCount >= MAX_RETRIES) {
      fail(new Error('Video playback kept pausing and could not be resumed.'));
      return;
    }
    clearRetryTimer();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (phase !== 'active' || isHidden() || pausedForBackpressure) return;
      if (isAtEnd()) {
        finish();
        return;
      }
      retryCount++;
      reportInterrupted();
      playAndSchedule();
    }, RETRY_DELAY_MS);
  };

  /**
   * pause イベント・フレームコールバック・AbortError のどれから来ても、
   * 1 回の一時停止は 1 回だけ扱う。
   */
  const handlePaused = () => {
    if (phase !== 'active' || !loaded || !video.paused) return;
    if (isAtEnd()) {
      finish();
      return;
    }
    if (isHidden() || pausedForBackpressure || retryTimer !== null) return;
    playAttempt++;
    // すぐ play() しない: 末尾では pause が ended より先に来る。
    scheduleRetry();
  };

  /** 再生はすべてここから始める。 */
  const playAndSchedule = () => {
    if (phase !== 'active' || !loaded || isHidden() || pausedForBackpressure) return;
    // 終端の video に play() すると先頭から再生し直してしまう。
    if (isAtEnd()) {
      finish();
      return;
    }

    const attempt = ++playAttempt;
    const isStale = () => attempt !== playAttempt || phase !== 'active';
    const handleStarted = () => {
      if (video.paused) {
        handlePaused();
        return;
      }
      reportResumed();
      requestNextFrame();
    };

    video.play().then(
      () => {
        if (!isStale()) handleStarted();
      },
      (error: unknown) => {
        if (isStale()) return;
        if ((error as { name?: string } | null)?.name === 'AbortError') handleStarted();
        else fail(error);
      }
    );
  };

  const processVideoFrame = () => {
    if (phase !== 'active') return;
    frameRequested = false;
    if (video.ended) {
      finish();
      return;
    }
    if (pausedForBackpressure) return;
    if (video.paused) {
      handlePaused();
      return;
    }

    // 進んだかどうかはここでだけ判定する (play() の解決は進捗ではない)。
    if (video.currentTime > furthestTime) {
      furthestTime = video.currentTime;
      retryCount = 0;
    }
    profiler.count('frames.callbackTicks');

    if (!evaluateCurrentFrame()) return;

    reportProgress();
    requestNextFrame();
  };

  const resume = () => {
    // 非表示の間に空いた枠は、表示に戻ったときに評価し直す。
    if (!pausedForBackpressure || phase !== 'active' || isHidden()) return;
    profiler.add('wait.pausedMs', performance.now() - pauseStartedAt);

    // 止めていたフレームをまず評価し直す (キューが空いたので capture になるはず)。
    // まだ埋まっていれば再び 'wait' になり、pausedForBackpressure は立ったまま。
    pausedForBackpressure = false;
    if (!evaluateCurrentFrame()) return;

    playAndSchedule();
  };

  // 非表示ではフレームコールバックが止まるのに再生が進むことがあるので、自分で止める。
  const holdWhileHidden = () => {
    clearRetryTimer();
    retryCount = 0;
    playAttempt++;
    video.pause();
    reportInterrupted();
  };

  const handleVisibilityChange = () => {
    if (phase !== 'active' || !loaded) return;
    if (isHidden()) {
      holdWhileHidden();
    } else if (pausedForBackpressure) {
      reportResumed();
      resume();
    } else {
      playAndSchedule();
    }
  };

  const handleLoadedData = () => {
    if (phase !== 'active' || loaded) return;
    video.width = video.videoWidth;
    video.height = video.videoHeight;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    onLoaded(video.videoWidth, video.videoHeight, getDuration() ?? video.duration);

    video.playbackRate = playbackRate;
    loaded = true;
    if (isHidden()) holdWhileHidden();
    else playAndSchedule();
  };

  const handleError = () => {
    const mediaError = video.error;
    fail(new Error(mediaError
      ? `Video error (code ${mediaError.code}): ${mediaError.message || 'no further detail'}`
      : 'Video error: the recording could not be read.'));
  };

  return {
    start: () => {
      video.addEventListener('loadeddata', handleLoadedData);
      video.addEventListener('ended', finish);
      video.addEventListener('pause', handlePaused);
      video.addEventListener('error', handleError);
      document.addEventListener('visibilitychange', handleVisibilityChange);
      video.src = url;
    },
    resume,
    cancel: () => {
      // 終了・失敗の後でも video の解放は必要。
      terminate('cancelled');
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  };
}
