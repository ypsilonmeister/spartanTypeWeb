/**
 * runOfflineAnalysis with keystroke stills: the real still source against a fake Worker.
 * The video source is replaced, so a fallback shows up as a createVideoFrameSource call.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { runOfflineAnalysis, type OfflineAnalysisProgress } from '../offlineAnalyzer';
import { createVideoFrameSource } from '../videoFrameSource';
import { ANALYSIS_PROFILE_STORAGE_KEY } from '../analysisProfiler';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { ReplayFixture } from '../../types/replay';
import type { KeystrokeStills, SessionData } from '../../types/session';
import type { WorkerRequest, WorkerResponse } from '../workerProtocol';

vi.mock('../videoFrameSource', () => ({ createVideoFrameSource: vi.fn() }));

type VideoOptions = Parameters<typeof createVideoFrameSource>[0];

const layout = parseKLE(US_60_STANDARD_DATA);
/** Screen pixel / 100 = layout unit. */
const HOMOGRAPHY = [0.01, 0, 0, 0, 0.01, 0, 0, 0, 1];

class FakeWorker {
  messages: WorkerRequest[] = [];
  listeners = new Set<(event: MessageEvent<WorkerResponse>) => void>();
  addEventListener(_: string, listener: (event: MessageEvent<WorkerResponse>) => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_: string, listener: (event: MessageEvent<WorkerResponse>) => void) {
    this.listeners.delete(listener);
  }
  postMessage(message: WorkerRequest) {
    this.messages.push(message);
  }
  emit(data: unknown) {
    for (const listener of this.listeners) listener({ data } as MessageEvent<WorkerResponse>);
  }
  get detects() {
    return this.messages.flatMap((m) => (m.type === 'DETECT' ? [m] : []));
  }
  get numHands() {
    return this.messages.flatMap((m) => (m.type === 'SET_OPTIONS' ? [m.numHands] : []));
  }
}

let worker: FakeWorker;
let onProgress: Mock<(progress: OfflineAnalysisProgress) => void>;
let onError: Mock<(error: Error) => void>;
let onComplete: Mock<(data: SessionData) => void>;
let video: VideoOptions | null;
let stored: Map<string, string>;
/** Indices of the stills that cannot be decoded. */
let broken: Set<number>;
const controls = { start: vi.fn(), cancel: vi.fn(), resume: vi.fn() };

const flush = () => vi.advanceTimersByTimeAsync(0);

function makeStills(count: number): KeystrokeStills {
  return {
    width: 1280,
    height: 720,
    items: Array.from({ length: count }, (_, i) => ({
      timestampMs: 1000 + i * 200 + 30,
      keystrokeIndices: [i],
      image: { size: 2048, still: i } as unknown as Blob,
    })),
    stats: { skipped: 0, failed: 0, timeoutCaptures: 0 },
  };
}

function start(count: number, stills = makeStills(count), onReplayCapture?: (f: ReplayFixture) => void) {
  return runOfflineAnalysis({
    unanalyzedData: {
      blob: new Blob(),
      videoOriginOffsetMs: -400,
      stills,
      keystrokes: Array.from({ length: count }, (_, i) => ({
        timestamp: 1000 + i * 200,
        key: 'a',
        code: 'KeyA',
      })),
      homography: HOMOGRAPHY,
    },
    layout,
    worker: worker as unknown as Worker,
    video: {} as HTMLVideoElement,
    canvas: {} as HTMLCanvasElement,
    onProgress,
    onComplete,
    onError,
    onReplayCapture,
  });
}

const optionRequests = () => worker.messages.flatMap((m) => (m.type === 'SET_OPTIONS' ? [m] : []));
/** The analysis requests; restores use the default running mode. */
const analysisRequests = () => optionRequests().filter((m) => m.runningMode === 'IMAGE');

async function options(ok = true, requestId = analysisRequests().at(-1)!.requestId) {
  worker.emit({ type: 'SET_OPTIONS_RESULT', numHands: 1, runningMode: 'IMAGE', requestId, ok });
  await flush();
}

let answered = 0;
/** Replies to the oldest unanswered DETECT with no hands. */
async function answer() {
  const request = worker.detects[answered++];
  worker.emit({
    type: 'DETECT_RESULT',
    timestamp: request.timestamp,
    requestId: request.requestId,
    results: { landmarks: [], handednesses: [] },
  });
  await flush();
}
async function answerAll() {
  while (answered < worker.detects.length) await answer();
  await vi.advanceTimersByTimeAsync(100);
}

const profile = () => JSON.parse(stored.get(ANALYSIS_PROFILE_STORAGE_KEY)!);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  stored = new Map();
  vi.stubGlobal('localStorage', { setItem: (k: string, v: string) => stored.set(k, v) });
  for (const method of ['log', 'info', 'warn', 'error', 'table', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  broken = new Set();
  vi.stubGlobal('createImageBitmap', vi.fn(async (input: { still?: number }) => {
    if (input.still !== undefined && broken.has(input.still)) throw new Error('corrupt');
    return { close: vi.fn() };
  }));
  worker = new FakeWorker();
  answered = 0;
  video = null;
  onProgress = vi.fn();
  onError = vi.fn();
  onComplete = vi.fn();
  vi.mocked(createVideoFrameSource).mockImplementation((opts) => {
    video = opts;
    return controls;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('analysis from stills', () => {
  it('reports analyzing before the first DETECT and never creates a video source', async () => {
    start(2);
    const statuses = () => onProgress.mock.calls.map(([p]) => p.status).filter(Boolean);
    await options();
    expect(statuses()).toEqual(['preparing', 'analyzing']);
    const analyzing = onProgress.mock.calls.findIndex(([p]) => p.status === 'analyzing');
    expect(worker.detects.length).toBeGreaterThan(0);
    expect(onProgress.mock.invocationCallOrder[analyzing]).toBeLessThan(
      vi.mocked(createImageBitmap).mock.invocationCallOrder[0]
    );
    expect(createVideoFrameSource).not.toHaveBeenCalled();
  });

  it('keeps still times as session times: the video offset is not applied', async () => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    start(2, makeStills(2), onReplayCapture);
    await options();
    await answerAll();
    const data = onComplete.mock.calls[0][0];
    expect(data.frames.map((f) => f.timestamp)).toEqual([1030, 1230]);
    expect(data.frameSource).toBe('stills');
    expect(data).not.toHaveProperty('videoOriginOffsetMs');
    const fixture = onReplayCapture.mock.calls[0][0];
    expect(fixture.frameSource).toBe('stills');
    expect(fixture).not.toHaveProperty('videoOriginOffsetMs');
    expect(worker.numHands).toEqual([1, 2]);
  });

  it('infers the expected hand and then the other one', async () => {
    start(1);
    await options();
    expect(worker.detects.map((d) => d.requestId)).toEqual(['expected']);
    await answer();
    expect(worker.detects.map((d) => d.requestId)).toEqual(['expected', 'other']);
  });

  it('analyses the full frame when the hand count cannot be changed', async () => {
    start(1);
    await options(false);
    expect(worker.detects.map((d) => d.requestId)).toEqual(['full']);
  });

  it('shows progress over the targets and an ETA without a duration', async () => {
    start(4);
    await options(false);
    await answer();
    const last = onProgress.mock.calls.at(-1)![0];
    expect(last.progress).toBe(25);
    expect(last.remainingMs).toEqual(expect.any(Number));
  });

  it('records the still counters and omits the video notes', async () => {
    start(2);
    await options();
    await answerAll();
    const { notes, counters, timings } = profile();
    expect(notes['analysis.frameSource']).toBe('stills');
    expect(counters).toMatchObject({ 'stills.count': 2, 'stills.totalKB': 4, 'stills.uncovered': 0 });
    expect(timings['decode.still'].calls).toBe(2);
    for (const name of ['analysis.playbackRate', 'analysis.videoOriginOffsetMs', 'video.frameCallback']) {
      expect(notes).not.toHaveProperty(name);
    }
  });

  it('uses the video when the stills do not cover the session', async () => {
    const stills = makeStills(3);
    stills.items.pop();
    start(3, stills);
    await options();
    expect(video).not.toBeNull();
  });
});

describe('unreadable stills', () => {
  it('goes on when coverage stays at 98% or more', async () => {
    broken = new Set([3]);
    start(100);
    await options();
    await answerAll();
    expect(createVideoFrameSource).not.toHaveBeenCalled();
    expect(onComplete.mock.calls[0][0].frameSource).toBe('stills');
    expect(profile().counters['stills.decodeErrors']).toBe(1);
  });

  it('finishes through the video when every still fails, without onError', async () => {
    broken = new Set([0, 1, 2]);
    start(3);
    await options();
    expect(video).not.toBeNull();
    expect(worker.numHands).toEqual([1, 2, 1]);
    expect(onProgress).toHaveBeenCalledWith({ progress: 0, remainingMs: null });
    await options();
    video!.onEnded();
    const data = onComplete.mock.calls[0][0];
    expect(data.frameSource).toBe('video');
    expect(data.videoOriginOffsetMs).toBe(-400);
    expect(onError).not.toHaveBeenCalled();
    expect(profile().notes['analysis.fallback']).toBe('stills-unreadable');
  });

  it('waits for pending replies before the video attempt and keeps them out of its result', async () => {
    broken = new Set([2]);
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    start(10, makeStills(10), onReplayCapture);
    await options(false);
    // Two inferences are pending, so the third still waits.
    expect(worker.detects).toHaveLength(2);
    await answer();
    // The broken third still is decoded now, with one reply still outstanding.
    expect(createVideoFrameSource).not.toHaveBeenCalled();
    await answer();
    await vi.advanceTimersByTimeAsync(100);
    expect(createVideoFrameSource).toHaveBeenCalledOnce();
    expect(worker.detects).toHaveLength(2);
    await options();
    video!.onEnded();
    expect(onComplete.mock.calls[0][0].frames).toEqual([]);
    expect(onReplayCapture.mock.calls[0][0].frames).toEqual([]);
  });

  async function fallBackWithOnePending() {
    broken = new Set([2]);
    const run = start(10);
    await options(false);
    await answer();
    return run;
  }

  it('can be cancelled while waiting', async () => {
    const run = await fallBackWithOnePending();
    run.cancel();
    await answer();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(createVideoFrameSource).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(worker.listeners.size).toBe(0);
    expect(worker.numHands).toEqual([1, 2]);
  });

  it('calls onError once when the replies never come', async () => {
    await fallBackWithOnePending();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onError).toHaveBeenCalledOnce();
    expect(createVideoFrameSource).not.toHaveBeenCalled();
    expect(worker.listeners.size).toBe(0);
  });

  it('calls onError once when the video attempt fails too', async () => {
    broken = new Set([0]);
    start(1);
    await options();
    video!.onError(new Error('video'));
    video!.onError(new Error('again'));
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('integration with IMAGE mode and coverage', () => {
  it('switches to IMAGE mode and restores VIDEO with two hands', async () => {
    start(2);
    await options();
    await answerAll();
    expect(optionRequests().map((m) => [m.numHands, m.runningMode])).toEqual([[1, 'IMAGE'], [2, 'VIDEO']]);
  });

  it('ignores a repeated reply to the stills attempt while the video attempt waits', async () => {
    broken = new Set([0]);
    start(1);
    const stale = analysisRequests()[0].requestId;
    await options();
    expect(analysisRequests()).toHaveLength(2);
    expect(analysisRequests()[1].requestId).not.toBe(stale);
    await options(true, stale);
    expect(controls.start).not.toHaveBeenCalled();
    await options();
    expect(controls.start).toHaveBeenCalledOnce();
  });

  it('reports the coverage of the stills run', async () => {
    start(2);
    await options();
    await answerAll();
    expect(onComplete.mock.calls[0][0].analysisCoverage).toEqual({
      totalKeystrokes: 2,
      processedKeystrokes: 2,
    });
  });

  it('does not count stills-attempt keystrokes in the fallback video coverage', async () => {
    broken = new Set([2]);
    start(10);
    await options(false);
    await answerAll();
    await options();
    video!.onEnded();
    expect(onComplete.mock.calls[0][0].analysisCoverage).toEqual({
      totalKeystrokes: 10,
      processedKeystrokes: 0,
    });
  });

  it('passes pause and resume of the fallback video through as status', async () => {
    broken = new Set([0]);
    start(1);
    await options();
    video!.onInterrupted!();
    video!.onResumed!();
    expect(onProgress.mock.calls.slice(-2).map(([p]) => p.status)).toEqual(['paused', 'analyzing']);
  });
});

describe('approach from neighbouring stills (#28)', () => {
  /** 打鍵の 30ms 後に静止画が 1 枚ずつある KeyA の列。 */
  function at(timestamps: number[]) {
    const stills = makeStills(timestamps.length);
    stills.items.forEach((still, i) => { still.timestampMs = timestamps[i] + 30; });
    runOfflineAnalysis({
      unanalyzedData: {
        blob: new Blob(),
        stills,
        keystrokes: timestamps.map((timestamp) => ({ timestamp, key: 'a', code: 'KeyA' })),
        homography: HOMOGRAPHY,
      },
      layout,
      worker: worker as unknown as Worker,
      video: {} as HTMLVideoElement,
      canvas: {} as HTMLCanvasElement,
      onProgress,
      onComplete,
      onError,
    });
  }

  /** 左手の小指と薬指だけがキーの近くにある結果。同じ高さなら指が決まらない。 */
  async function emitHand(index: number, pinkyY = 250) {
    const { requestId, timestamp } = worker.detects[index];
    const normalize = (x: number, y: number) => ({ x: (1280 - x) / 1280, y: y / 720, z: 0 });
    const landmarks = Array.from({ length: 21 }, () => normalize(600, 700));
    landmarks[0] = normalize(100, 600);
    landmarks[20] = normalize(205, pinkyY);
    landmarks[16] = normalize(245, 250);
    worker.emit({
      type: 'DETECT_RESULT',
      requestId,
      timestamp,
      results: { landmarks: [landmarks], handednesses: [] },
    });
    await flush();
  }

  it('uses the previous keystroke still when it is within 100ms', async () => {
    at([1000, 1080]);
    await options(false);
    await emitHand(0);
    await emitHand(1);
    expect(worker.detects[2]).toMatchObject({ requestId: 'approach:1110:1030:full', timestamp: 1030 });
    await emitHand(2, 170);
    await vi.advanceTimersByTimeAsync(100);
    const [first, second] = onComplete.mock.calls[0][0].keystrokes;
    expect(first.undeterminedReason).toBe('ambiguous');
    expect(second).toMatchObject({ predictedFinger: 'LeftPinky', isCorrectFinger: true });
  });

  it('judges on the single still when no earlier one is close enough', async () => {
    at([1000, 1400]);
    await options(false);
    await emitHand(0);
    await emitHand(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(worker.detects).toHaveLength(2);
    expect(onComplete.mock.calls[0][0].keystrokes.map((k) => k.undeterminedReason))
      .toEqual(['ambiguous', 'ambiguous']);
    expect(profile().counters['approach.unavailable']).toBe(2);
  });

  it('keeps the press image when only the approach region fails', async () => {
    // 1 枚目の静止画の呼び出し順: 復号、押下の全体、接近量の全体。
    vi.mocked(createImageBitmap)
      .mockResolvedValueOnce({ close: vi.fn() } as unknown as ImageBitmap)
      .mockResolvedValueOnce({ close: vi.fn() } as unknown as ImageBitmap)
      .mockRejectedValueOnce(new Error('no memory'));
    at([1000, 1080]);
    await options(false);
    await emitHand(0);
    await emitHand(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(worker.detects).toHaveLength(2);
    expect(createVideoFrameSource).not.toHaveBeenCalled();
    expect(onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([1030, 1110]);
  });

  it('does not wait for an unsent approach inference when falling back to the video', async () => {
    broken = new Set([2]);
    at([1000, 1080, 1160]);
    await options(false);
    let finish!: (image: ImageBitmap) => void;
    vi.mocked(createImageBitmap).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await emitHand(1);
    await emitHand(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(createVideoFrameSource).toHaveBeenCalledOnce();
    const close = vi.fn();
    finish({ close } as unknown as ImageBitmap);
    await flush();
    expect(close).toHaveBeenCalledOnce();
    expect(worker.detects).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();
  });
});
