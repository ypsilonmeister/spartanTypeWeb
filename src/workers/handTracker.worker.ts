import type { HandLandmarker, HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { createHandLandmarkerWithFallback, describeFailure } from '../infra/createHandLandmarker';
import type { HandLandmarkerDelegate } from '../infra/createHandLandmarker';
import type {
  DetectProfile,
  DetectRequest,
  HandRunningMode,
  SetOptionsRequest,
  WorkerRequest,
  WorkerResponse
} from '../infra/workerProtocol';
import { isAnalysisProfilingEnabled } from '../infra/analysisProfiler';

let landmarker: HandLandmarker | null = null;
let activeDelegate: HandLandmarkerDelegate = 'GPU';
let isInitializing = false;
let timestampOffset = 0;
let lastDetectTimestamp = -Infinity;
// createHandLandmarkerOptions の初期値と合わせる。
let runningMode: HandRunningMode = 'VIDEO';
// setOptions が失敗し、実際のモードが上の値と違うかもしれない。
let modeUncertain = false;

function getMonotonicDetectTimestamp(timestamp: number): number {
  if (!Number.isFinite(timestamp)) {
    return lastDetectTimestamp + 1;
  }

  if (timestamp + timestampOffset <= lastDetectTimestamp) {
    timestampOffset = lastDetectTimestamp + 1 - timestamp;
  }

  lastDetectTimestamp = timestamp + timestampOffset;
  return lastDetectTimestamp;
}

// Initialize the landmarker when the worker starts (GPU, then CPU).
async function initLandmarker() {
  if (landmarker || isInitializing) return;
  isInitializing = true;
  try {
    ({ landmarker, delegate: activeDelegate } = await createHandLandmarkerWithFallback());

    if (isAnalysisProfilingEnabled) {
      console.log(`[AnalysisProfile] HandLandmarker delegate: ${activeDelegate}`);
    }

    self.postMessage({ type: 'INIT_SUCCESS', delegate: activeDelegate } satisfies WorkerResponse);
  } catch (err) {
    self.postMessage({
      type: 'INIT_ERROR',
      error: describeFailure(err)
    } satisfies WorkerResponse);
  } finally {
    isInitializing = false;
  }
}

// numHands と runningMode を実行時に切り替える。setOptions はグラフを作り直すため
// 1 フレームごとではなく解析の開始/終了で呼ぶ。
async function applyOptions({ numHands, runningMode: nextMode, requestId }: SetOptionsRequest) {
  const reply = (ok: boolean, error?: string) => {
    self.postMessage({
      type: 'SET_OPTIONS_RESULT',
      numHands,
      runningMode: nextMode,
      requestId,
      ok,
      error
    } satisfies WorkerResponse);
  };
  if (!landmarker) {
    reply(false, 'HandLandmarker is not initialized.');
    return;
  }
  try {
    // 1.3.0 の setOptions は、後で失敗してもモードの切替は済ませている。
    runningMode = nextMode;
    await landmarker.setOptions({ numHands, runningMode: nextMode });
    modeUncertain = false;
    reply(true);
  } catch (err) {
    modeUncertain = true;
    reply(false, err instanceof Error ? err.message : String(err));
  }
}

function detectWith(
  target: HandLandmarker,
  mode: HandRunningMode,
  image: ImageBitmap,
  timestamp: number
): HandLandmarkerResult {
  // IMAGE モードはタイムスタンプを使わないので、単調増加の時計も進めない。
  return mode === 'IMAGE'
    ? target.detect(image)
    : target.detectForVideo(image, getMonotonicDetectTimestamp(timestamp));
}

// setOptions に失敗した後は実際のモードが分からないので、例外なら一度だけ他方を試す。
function detectHands(target: HandLandmarker, image: ImageBitmap, timestamp: number): HandLandmarkerResult {
  try {
    return detectWith(target, runningMode, image, timestamp);
  } catch (firstError) {
    if (!modeUncertain) throw firstError;
    const otherMode: HandRunningMode = runningMode === 'IMAGE' ? 'VIDEO' : 'IMAGE';
    let results: HandLandmarkerResult;
    try {
      results = detectWith(target, otherMode, image, timestamp);
    } catch {
      throw firstError;
    }
    runningMode = otherMode;
    modeUncertain = false;
    return results;
  }
}

function detect(request: DetectRequest) {
  // 送り手は応答を受けて次を送るので、推論できなくても必ず 1 回は返す。
  if (!landmarker || !request.image) {
    request.image?.close?.();
    self.postMessage({
      type: 'DETECT_ERROR',
      error: landmarker ? 'DETECT request has no image.' : 'HandLandmarker is not initialized.',
      timestamp: request.timestamp,
      keystrokeIndex: request.keystrokeIndex,
      requestId: request.requestId
    } satisfies WorkerResponse);
    return;
  }

  try {
    const detectStart = isAnalysisProfilingEnabled ? performance.now() : 0;
    const results = detectHands(landmarker, request.image, request.timestamp);
    const profile: DetectProfile | undefined = isAnalysisProfilingEnabled
      ? { detectMs: performance.now() - detectStart, delegate: activeDelegate, runningMode }
      : undefined;

    // Post results back to main thread.
    // keystrokeIndex はリアルタイム解析で送られてきた場合のみ存在し、
    // 応答をトリガーとなったキーストロークへ確実に対応付けるために echo back する。
    self.postMessage({
      type: 'DETECT_RESULT',
      results,
      timestamp: request.timestamp,
      keystrokeIndex: request.keystrokeIndex,
      requestId: request.requestId,
      profile
    } satisfies WorkerResponse);
  } catch (err) {
    console.error('Worker detection error:', err);
    self.postMessage({
      type: 'DETECT_ERROR',
      error: String(err),
      timestamp: request.timestamp,
      keystrokeIndex: request.keystrokeIndex,
      requestId: request.requestId
    } satisfies WorkerResponse);
  } finally {
    // Ensure we don't leak ImageBitmaps
    if (typeof request.image.close === 'function') {
      request.image.close();
    }
  }
}

// SET_OPTIONS と DETECT は届いた順に、前の処理が終わってから実行する。
let queue: Promise<void> = Promise.resolve();

function enqueue(task: () => void | Promise<void>) {
  queue = queue.then(task).catch((err) => console.error('Worker task error:', err));
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const request = e.data;

  if (request.type === 'INIT') {
    initLandmarker();
  } else if (request.type === 'SET_OPTIONS') {
    enqueue(() => applyOptions(request));
  } else if (request.type === 'DETECT') {
    enqueue(() => detect(request));
  }
};
