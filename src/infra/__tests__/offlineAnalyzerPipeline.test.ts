/**
 * runOfflineAnalysis against a fake Worker, with the video frame source replaced so the
 * test drives decideFrame / onFrame / onEnded directly.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { runOfflineAnalysis, type OfflineAnalysisProgress } from '../offlineAnalyzer';
import { createVideoFrameSource } from '../videoFrameSource';
import { parseReplayFixture, replaySession } from '../../domain/replay';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { ReplayFixture } from '../../types/replay';
import { TypingSession } from '../../domain/typingSession';
import type { SessionData } from '../../types/session';
import type { WorkerRequest, WorkerResponse } from '../workerProtocol';

vi.mock('../videoFrameSource', () => ({ createVideoFrameSource: vi.fn() }));

type SourceOptions = Parameters<typeof createVideoFrameSource>[0];

const layout = parseKLE(US_60_STANDARD_DATA);
const WIDTH = 1280;
const HEIGHT = 720;
/** Screen pixel / 100 = layout unit. */
const HOMOGRAPHY = [0.01, 0, 0, 0, 0.01, 0, 0, 0, 1];
const KEY_A = { x: 225, y: 250 };
const AWAY = { x: 600, y: 700 };
/** Raw-frame x range of each crop region for a left-hand key on mirrored video. */
const CROPS = { expected: { x: 512, width: 768 }, other: { x: 0, width: 768 }, full: { x: 0, width: WIDTH } };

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
    return this.messages.filter((m) => m.type === 'DETECT');
  }
  get switches() {
    return this.messages.filter((m) => m.type === 'SET_OPTIONS');
  }
  /** Requested options in order, e.g. ['1:IMAGE', '2:VIDEO']. */
  get options() {
    return this.switches.map((m) => `${m.numHands}:${m.runningMode}`);
  }
}

const SWITCH = '1:IMAGE';
const RESTORE = '2:VIDEO';

const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap;

/** A detection result for one region: one fingertip (pinky unless given) at `tip`, everything else far away. */
function result(region: keyof typeof CROPS, timestamp: number, wristX?: number, tip = AWAY, tipIndex = 20) {
  const crop = CROPS[region];
  const normalize = (p: { x: number; y: number }) => ({
    x: (WIDTH - p.x - crop.x) / crop.width,
    y: p.y / HEIGHT,
    z: 0,
  });
  const landmarks = Array.from({ length: 21 }, () => normalize(AWAY));
  if (wristX !== undefined) {
    landmarks[0] = normalize({ x: wristX, y: 600 });
    landmarks[tipIndex] = normalize(tip);
  }
  return {
    type: 'DETECT_RESULT',
    timestamp,
    requestId: region,
    results: { landmarks: wristX === undefined ? [] : [landmarks], handednesses: [] },
  };
}

let worker: FakeWorker;
let video: Partial<HTMLVideoElement>;
let onProgress: Mock<(progress: OfflineAnalysisProgress) => void>;
let onError: Mock<(error: Error) => void>;
let source: SourceOptions;
const controls = { start: vi.fn(), cancel: vi.fn(), resume: vi.fn() };

function start(
  codes: [string, number][] = [['KeyA', 100]],
  onReplayCapture?: (fixture: ReplayFixture) => void,
  videoOriginOffsetMs?: number,
  blob: Blob | null = new Blob()
) {
  const onComplete = vi.fn<(data: SessionData) => void>();
  onProgress = vi.fn<(progress: OfflineAnalysisProgress) => void>();
  onError = vi.fn<(error: Error) => void>();
  const run = runOfflineAnalysis({
    unanalyzedData: {
      blob,
      videoOriginOffsetMs,
      keystrokes: codes.map(([code, timestamp]) => ({ timestamp, key: code, code })),
      homography: HOMOGRAPHY,
    },
    layout,
    worker: worker as unknown as Worker,
    video: video as HTMLVideoElement,
    canvas: { width: WIDTH, height: HEIGHT } as HTMLCanvasElement,
    onProgress,
    onComplete,
    onError,
    onReplayCapture,
  });
  return { run, onComplete };
}

/** Replies to `request`, by default the latest switch to IMAGE. */
async function reply(ok = true, request = worker.switches.filter((m) => m.runningMode === 'IMAGE').at(-1)) {
  const { numHands, runningMode, requestId } = request!;
  worker.emit({ type: 'SET_OPTIONS_RESULT', numHands, runningMode, requestId, ok });
  await vi.advanceTimersByTimeAsync(0);
}

/** Presents a frame the way the real source does: decide, then one bitmap per region. */
function present(timestamp: number) {
  const decision = source.decideFrame(timestamp);
  if (typeof decision === 'string') return { decision, regions: [] as string[], bitmaps: [] };
  const bitmaps = decision.regions.map(() => bitmap());
  decision.regions.forEach((region, i) => source.onFrame(bitmaps[i], timestamp, region.id));
  return { decision: decision.action, regions: decision.regions.map((r) => r.id), bitmaps };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  // 接近量の切り出し・複製。
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap()));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  worker = new FakeWorker();
  video = {};
  vi.mocked(createVideoFrameSource).mockImplementation((options) => {
    source = options;
    return controls;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('home position check replies', () => {
  it('ignores a late result and error: pending count and recorded frames do not change', async () => {
    const { onComplete } = start([['KeyA', 100], ['KeyA', 400], ['KeyA', 700]]);
    await reply();
    present(100);
    present(400);
    // 2 枠とも推論中。
    expect(source.decideFrame(700)).toBe('wait');

    const late = { timestamp: 100, requestId: 'home-check:1' };
    worker.emit({ ...result('full', 5), ...late });
    worker.emit({ type: 'DETECT_ERROR', error: 'boom', ...late });
    expect(source.decideFrame(700)).toBe('wait');
    expect(controls.resume).not.toHaveBeenCalled();

    worker.emit(result('expected', 100, 100, KEY_A));
    worker.emit(result('expected', 400, 100, KEY_A));
    source.onEnded();
    expect(onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([100, 400]);
  });
});

describe('realtime feedback replies', () => {
  it('ignores a late result and error: pending count and recorded frames do not change', async () => {
    const { onComplete } = start([['KeyA', 100], ['KeyA', 400], ['KeyA', 700]]);
    await reply();
    present(100);
    present(400);

    const late = { timestamp: 100, requestId: 'realtime:1' };
    worker.emit({ ...result('full', 5), ...late });
    worker.emit({ type: 'DETECT_ERROR', error: 'boom', ...late });
    expect(source.decideFrame(700)).toBe('wait');
    expect(controls.resume).not.toHaveBeenCalled();

    worker.emit(result('expected', 100, 100, KEY_A));
    worker.emit(result('expected', 400, 100, KEY_A));
    source.onEnded();
    expect(onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([100, 400]);
  });
});

describe('expected-hand crop', () => {
  it('settles with one inference and closes the unused bitmap', async () => {
    const { onComplete } = start();
    await reply();
    const frame = present(100);
    expect(frame.regions).toEqual(['expected', 'other']);
    expect(worker.detects).toHaveLength(1);
    worker.emit(result('expected', 100, 100, KEY_A));
    expect(worker.detects).toHaveLength(1);
    expect(frame.bitmaps[1].close).toHaveBeenCalledOnce();
    source.onEnded();
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({
      predictedFinger: 'LeftPinky',
      isCorrectFinger: true,
    });
  });

  it('runs the other side on a miss and merges both hands', async () => {
    const { onComplete } = start();
    await reply();
    const frame = present(100);
    worker.emit(result('expected', 100, 100));
    expect(worker.detects).toHaveLength(2);
    expect(worker.detects[1]).toMatchObject({ requestId: 'other', image: frame.bitmaps[1] });
    worker.emit(result('other', 100, 1100, KEY_A, 8));
    source.onEnded();
    const data = onComplete.mock.calls[0][0];
    expect(data.frames).toHaveLength(1);
    expect(Object.keys(data.frames[0].mappedTips)).toEqual(
      expect.arrayContaining(['LeftPinky', 'RightIndex'])
    );
    expect(data.keystrokes[0]).toMatchObject({ predictedFinger: 'RightIndex' });
  });

  it('uses the full frame when one frame covers keys of both hands', async () => {
    start([['KeyA', 100], ['KeyJ', 100]]);
    await reply();
    expect(present(100).regions).toEqual(['full']);
  });
});

describe('worker options', () => {
  it('requests one hand in IMAGE mode with a request ID', () => {
    start();
    expect(worker.switches).toEqual([
      { type: 'SET_OPTIONS', numHands: 1, runningMode: 'IMAGE', requestId: expect.any(String) },
    ]);
  });

  it('falls back to full frames when the change is rejected', async () => {
    start();
    await reply(false);
    expect(controls.start).toHaveBeenCalledOnce();
    expect(present(100).regions).toEqual(['full']);
  });

  it('falls back to full frames after 5s without a reply', async () => {
    start();
    await vi.advanceTimersByTimeAsync(4999);
    expect(controls.start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(controls.start).toHaveBeenCalledOnce();
    expect(present(100).regions).toEqual(['full']);
  });

  it('restores two hands and VIDEO mode after completion', async () => {
    start();
    await reply();
    source.onEnded();
    expect(worker.options).toEqual([SWITCH, RESTORE]);
  });

  it('restores two hands and VIDEO mode when cancelled before the reply', () => {
    const { run } = start();
    run.cancel();
    expect(worker.options).toEqual([SWITCH, RESTORE]);
  });

  it('restores two hands and VIDEO mode when the reply arrives after the timeout', async () => {
    start();
    await vi.advanceTimersByTimeAsync(5000);
    await reply();
    source.onEnded();
    expect(worker.options).toEqual([SWITCH, RESTORE]);
  });
});

describe('shared worker options', () => {
  it('ignores the reply to an earlier restore while waiting for its own switch', async () => {
    start().run.cancel();
    const restore = worker.switches[1];
    start();
    await reply(true, restore);
    expect(controls.start).not.toHaveBeenCalled();
    await reply();
    expect(controls.start).toHaveBeenCalledOnce();
  });

  it.each([true, false])('is started only by its own reply after a cancelled run (stale ok: %s)', async (staleOk) => {
    start().run.cancel();
    const [first, restore] = worker.switches;
    start();
    await reply(staleOk, first);
    await reply(true, restore);
    expect(controls.start).not.toHaveBeenCalled();
    await reply();
    expect(controls.start).toHaveBeenCalledOnce();
    expect(present(100).regions).toEqual(['expected', 'other']);
  });

  it('gives every switch and restore its own request ID', () => {
    start().run.cancel();
    start().run.cancel();
    expect(new Set(worker.switches.map((m) => m.requestId)).size).toBe(4);
  });
});

describe('DETECT_ERROR', () => {
  const error = (requestId: string) => ({ type: 'DETECT_ERROR', error: 'boom', timestamp: 100, requestId });

  it.each(['expected', 'other', 'full'] as const)('releases the slot for the %s region', async (region) => {
    const { onComplete } = start();
    await reply(region !== 'full');
    const frame = present(100);
    if (region === 'other') worker.emit(result('expected', 100, 100));
    worker.emit(error(region));
    if (region === 'expected') expect(frame.bitmaps[1].close).toHaveBeenCalledOnce();
    expect(controls.resume).toHaveBeenCalled();
    // Nothing is pending any more, so completion needs no retry timer.
    source.onEnded();
    expect(onComplete).toHaveBeenCalledOnce();
  });
});

describe('finalize', () => {
  it('waits for pending frames', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    source.onEnded();
    await vi.advanceTimersByTimeAsync(300);
    expect(onComplete).not.toHaveBeenCalled();
    worker.emit(result('expected', 100, 100, KEY_A));
    await vi.advanceTimersByTimeAsync(100);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete.mock.calls[0][0].frames).toHaveLength(1);
  });

  it('gives up after 100 retries of 100ms and completes once with a warning', async () => {
    const { onComplete } = start();
    await reply();
    const frame = present(100);
    source.onEnded();
    await vi.advanceTimersByTimeAsync(9999);
    expect(onComplete).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Timed out'));
    expect(frame.bitmaps[1].close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onComplete).toHaveBeenCalledOnce();
  });
});

describe('cancel', () => {
  it.each([false, true])('cleans up without completing (during finalize wait: %s)', async (ended) => {
    const { run, onComplete } = start();
    await reply();
    const frame = present(100);
    if (ended) source.onEnded();
    run.cancel();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onComplete).not.toHaveBeenCalled();
    expect(worker.listeners.size).toBe(0);
    expect(controls.cancel).toHaveBeenCalledOnce();
    expect(frame.bitmaps[1].close).toHaveBeenCalledOnce();
    expect(worker.options).toEqual([SWITCH, RESTORE]);
  });
});

describe('backpressure', () => {
  it('waits on the third pending frame and resumes on a result', async () => {
    start([['KeyA', 100], ['KeyA', 200], ['KeyA', 300]]);
    await reply();
    present(100);
    present(200);
    expect(present(300).decision).toBe('wait');
    expect(controls.resume).not.toHaveBeenCalled();
    worker.emit(result('expected', 100, 100, KEY_A));
    expect(controls.resume).toHaveBeenCalledOnce();
    expect(present(300).decision).toBe('capture');
  });
});

describe('replay capture', () => {
  it('replays to the same keystrokes as onComplete', async () => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    const { onComplete } = start([['KeyA', 100], ['KeyA', 900]], onReplayCapture);
    await reply();
    present(100);
    worker.emit(result('expected', 100, 100));
    worker.emit(result('other', 100, 1100, KEY_A));
    present(900);
    worker.emit(result('expected', 900, 100, KEY_A));
    source.onEnded();

    const fixture = parseReplayFixture(JSON.parse(JSON.stringify(onReplayCapture.mock.calls[0][0])));
    expect(fixture.provenance).toBe('recorded');
    expect(fixture.labels).toBeNull();
    expect(replaySession(fixture).keystrokes).toEqual(onComplete.mock.calls[0][0].keystrokes);
    expect(onReplayCapture.mock.invocationCallOrder[0]).toBeLessThan(
      onComplete.mock.invocationCallOrder[0]
    );
  });
});

describe('video origin offset', () => {
  it.each([
    [-50, 250],
    [0, 200],
    [50, 150],
  ])('offset %d picks video frame %d for a keystroke at 200', async (offset, videoMs) => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    const { onComplete } = start([['KeyA', 200]], onReplayCapture, offset);
    await reply();
    const frames = [100, 150, 200, 250].map((t) => ({ t, regions: present(t).regions }));
    // 打鍵の 100ms 前以降で最初のフレームは、接近量用に画像だけ保持する。
    const pressed = frames.filter((f) => f.regions.some((r) => r !== 'approach'));
    expect(pressed.map((f) => f.t)).toEqual([videoMs]);
    const approached = frames.filter((f) => f.regions.includes('approach'));
    expect(approached.map((f) => f.t + offset)).toEqual([Math.max(100, 100 + offset)]);
    // The worker keeps raw video time; the crop fallback still matches on it.
    expect(worker.detects[0]).toMatchObject({ timestamp: videoMs });
    worker.emit(result('expected', videoMs, 100));
    expect(worker.detects[1]).toMatchObject({ requestId: 'other', timestamp: videoMs });
    worker.emit(result('other', videoMs, 1100, KEY_A, 8));
    // 記録時は Q を左右とも推論する。
    for (let i = 0; i < 2; i++) {
      await vi.advanceTimersByTimeAsync(0);
      const approach = worker.detects[worker.detects.length - 1];
      worker.emit({ ...result('full', approach.timestamp), requestId: approach.requestId });
    }
    source.onEnded();

    const data = onComplete.mock.calls[0][0];
    expect(data.videoOriginOffsetMs).toBe(offset);
    expect(data.frames.map((f) => f.timestamp)).toEqual([200]);
    expect(data.keystrokes[0]).toMatchObject({ timestamp: 200, predictedFinger: 'RightIndex' });
    const fixture = onReplayCapture.mock.calls[0][0];
    expect(fixture.videoOriginOffsetMs).toBe(offset);
    expect(fixture.frames.map((f) => f.timestamp)).toEqual([200]);
  });

  it.each([-50, 50])('replay does not apply offset %d a second time', async (offset) => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    const { onComplete } = start([['KeyA', 200], ['KeyA', 260]], onReplayCapture, offset);
    await reply(false);
    present(200 - offset);
    worker.emit(result('full', 200 - offset, 100, KEY_A));
    present(260 - offset);
    worker.emit(result('full', 260 - offset, 1100, KEY_A, 8));
    // 記録時は全打鍵の Q も推論する。
    await vi.advanceTimersByTimeAsync(0);
    const approach = worker.detects[worker.detects.length - 1];
    worker.emit({ ...result('full', approach.timestamp), requestId: approach.requestId });
    source.onEnded();

    const data = onComplete.mock.calls[0][0];
    expect(data.keystrokes.map((k) => k.predictedFinger)).toEqual(['LeftPinky', 'RightIndex']);
    const fixture = parseReplayFixture(JSON.parse(JSON.stringify(onReplayCapture.mock.calls[0][0])));
    const replayed = replaySession(fixture);
    expect(replayed.frames).toEqual(data.frames);
    expect(replayed.keystrokes).toEqual(data.keystrokes);
  });

  it('stays absent when unmeasured', async () => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    const { onComplete } = start([['KeyA', 200]], onReplayCapture);
    await reply(false);
    present(200);
    worker.emit(result('full', 200, 100, KEY_A));
    source.onEnded();
    expect(onComplete.mock.calls[0][0]).not.toHaveProperty('videoOriginOffsetMs');
    expect(onReplayCapture.mock.calls[0][0]).not.toHaveProperty('videoOriginOffsetMs');
    expect(onComplete.mock.calls[0][0].frames[0].timestamp).toBe(200);
  });

  it('is attached when there is no video', () => {
    const { onComplete } = start([['KeyA', 200]], undefined, -40, null);
    expect(onComplete.mock.calls[0][0].videoOriginOffsetMs).toBe(-40);
  });
});

describe('errors', () => {
  it('reports a video error once and never completes', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    source.onError(new Error('decode failed'));
    source.onError(new Error('again'));
    source.onEnded();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onError).toHaveBeenCalledExactlyOnceWith(new Error('decode failed'));
    expect(onComplete).not.toHaveBeenCalled();
    expect(worker.listeners.size).toBe(0);
    expect(worker.options).toEqual([SWITCH, RESTORE]);
  });

  it('does not complete after an error while a finalize retry is queued', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    source.onEnded();
    source.onError(new Error('late'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('reports an export exception', async () => {
    vi.spyOn(TypingSession.prototype, 'exportSession').mockImplementation(() => {
      throw new Error('export failed');
    });
    const { onComplete } = start();
    await reply();
    source.onEnded();
    expect(onError).toHaveBeenCalledExactlyOnceWith(new Error('export failed'));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('stays silent after cancel', async () => {
    const { run } = start();
    await reply();
    run.cancel();
    source.onError(new Error('play interrupted'));
    expect(onError).not.toHaveBeenCalled();
  });

  it('drops the option wait on cancel', async () => {
    const { run } = start();
    run.cancel();
    await vi.advanceTimersByTimeAsync(6000);
    expect(console.warn).not.toHaveBeenCalled();
    expect(controls.start).not.toHaveBeenCalled();
  });
});

describe('progress', () => {
  const estimates = () => onProgress.mock.calls.flatMap(([p]) => (p.remainingMs === undefined ? [] : [p.remainingMs]));
  const statuses = () => onProgress.mock.calls.flatMap(([p]) => (p.status ? [p.status] : []));
  const profiled = (message: object, detectMs: number) => ({
    ...message,
    profile: { detectMs, delegate: 'CPU', runningMode: 'IMAGE' },
  });

  it('emits status codes', async () => {
    start();
    await reply();
    source.onLoaded(WIDTH, HEIGHT, 1);
    source.onEnded();
    expect(statuses()).toEqual(['preparing', 'analyzing', 'finalizing']);
  });

  it('estimates from every keystroke a frame covers, counting a fallback once with both times', async () => {
    Object.assign(video, { duration: 3, currentTime: 0 });
    // The first frame covers two targets, the second one covers one.
    start([['KeyA', 100], ['KeyA', 100], ['KeyA', 900]]);
    await reply();
    source.onProgress(0);
    expect(estimates()).toEqual([null]);

    present(100);
    worker.emit(profiled(result('expected', 100, 100), 3000));
    expect(estimates()).toEqual([null]);
    worker.emit(profiled(result('other', 100, 1100, KEY_A), 1000));
    // 4000 ms for 2 targets, 1 target left.
    expect(estimates().at(-1)).toBe(2000);
  });

  it('counts a failed frame as done without using its time', async () => {
    Object.assign(video, { duration: 3, currentTime: 0 });
    start([['KeyA', 100], ['KeyA', 900]]);
    await reply();
    present(100);
    worker.emit({ type: 'DETECT_ERROR', error: 'boom', timestamp: 100, requestId: 'expected' });
    // One target left and no timed sample yet.
    expect(estimates().at(-1)).toBeNull();
    present(900);
    worker.emit(profiled(result('expected', 900, 100, KEY_A), 500));
    // Nothing left: only playback remains.
    expect(estimates().at(-1)).toBe(1000);
  });
});

describe('approach (ambiguous keystrokes)', () => {
  /** KeyA (LeftPinky) の芯は (2.25, 2.5)U。期待指と左手の薬指が同じ距離になる 2 点。 */
  const PINKY = { x: 205, y: 250 };
  const RING = { x: 245, y: 250 };

  interface Tip { wristX: number; tips: Record<number, { x: number; y: number }> }

  /** 領域 1 つぶんの応答。hands の指定がない点は遠くに置く。 */
  function reply2(requestId: string, timestamp: number, hands: Tip[]) {
    const region = requestId.startsWith('approach:') ? requestId.split(':')[3] : requestId;
    const crop = region === 'full' ? CROPS.full
      : region === 'left' || region === 'expected' ? CROPS.expected : CROPS.other;
    const normalize = (p: { x: number; y: number }) => ({
      x: (WIDTH - p.x - crop.x) / crop.width,
      y: p.y / HEIGHT,
      z: 0,
    });
    const landmarks = hands.map(({ wristX, tips }) => {
      const points = Array.from({ length: 21 }, () => normalize(AWAY));
      points[0] = normalize({ x: wristX, y: 600 });
      for (const [index, tip] of Object.entries(tips)) points[Number(index)] = normalize(tip);
      return points;
    });
    return { type: 'DETECT_RESULT', timestamp, requestId, results: { landmarks, handednesses: [] } };
  }
  const ambiguous: Tip = { wristX: 100, tips: { 20: PINKY, 16: RING } };
  /** 打鍵前は小指だけが上 (キーから 0.8U) にある: 小指が近づいて打った。 */
  const pinkyAbove: Tip = { wristX: 100, tips: { 20: { x: 205, y: 170 }, 16: RING } };
  const clear: Tip = { wristX: 100, tips: { 20: KEY_A } };

  const lastRequest = () => worker.detects[worker.detects.length - 1];
  const answer = (hands: Tip[]) => {
    const { requestId, timestamp } = lastRequest();
    worker.emit(reply2(requestId!, timestamp, hands));
  };
  const flush = () => vi.advanceTimersByTimeAsync(0);
  /** P の 2 領域 (期待する手は曖昧、逆の手は空) に答える。 */
  const answerPress = async (pMs: number) => {
    worker.emit(reply2('expected', pMs, [ambiguous]));
    worker.emit(reply2('other', pMs, []));
    await flush();
  };

  it('makes no extra inference for a clear keystroke and closes the kept image', async () => {
    const { onComplete } = start([['KeyA', 200]]);
    await reply();
    const before = present(100);
    expect(before.regions).toEqual(['approach']);
    present(200);
    worker.emit(reply2('expected', 200, [clear]));
    expect(worker.detects).toHaveLength(1);
    expect(before.bitmaps[0].close).toHaveBeenCalledOnce();
    source.onEnded();
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({ isCorrectFinger: true });
  });

  it('infers only the needed side and decides by the approach', async () => {
    const { onComplete } = start([['KeyA', 200]]);
    await reply();
    const before = present(100);
    present(200);
    await answerPress(200);
    expect(lastRequest()).toMatchObject({ requestId: 'approach:200:100:left', timestamp: 100 });
    answer([pinkyAbove]);
    expect(worker.detects).toHaveLength(3);
    expect(before.bitmaps[0].close).toHaveBeenCalledOnce();
    source.onEnded();
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({
      predictedFinger: 'LeftPinky',
      isCorrectFinger: true,
    });
    expect(onComplete.mock.calls[0][0].frames).toHaveLength(1);
  });

  it('stays unknown without a previous frame', async () => {
    const { onComplete } = start([['KeyA', 200]]);
    await reply();
    present(200);
    await answerPress(200);
    expect(worker.detects).toHaveLength(2);
    source.onEnded();
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({ undeterminedReason: 'ambiguous' });
    expect(onComplete.mock.calls[0][0].keystrokes[0]).not.toHaveProperty('isCorrectFinger');
  });

  it.each(['expected', 'full'])('gives each keystroke of one press frame its own Q (%s)', async (mode) => {
    const record = vi.spyOn(TypingSession.prototype, 'recordApproach');
    start([['KeyA', 200], ['KeyA', 260]]);
    await reply(mode === 'expected');
    present(110);
    present(170);
    present(270);
    if (mode === 'expected') await answerPress(270);
    else {
      worker.emit(reply2('full', 270, [ambiguous]));
      await flush();
    }
    const region = mode === 'expected' ? 'left' : 'full';
    expect(lastRequest()).toMatchObject({ requestId: `approach:270:110:${region}`, timestamp: 110 });
    answer([pinkyAbove]);
    await flush();
    expect(lastRequest()).toMatchObject({ requestId: `approach:270:170:${region}`, timestamp: 170 });
    expect(record).not.toHaveBeenCalled();
    answer([ambiguous]);
    expect(record.mock.calls.map(([r]) => [r.keystrokeIndex, r.timestamp])).toEqual([[0, 110], [1, 170]]);
  });

  it('keeps other work intact when Q has the time of another press frame', async () => {
    const { onComplete } = start([['KeyA', 100], ['KeyA', 200]]);
    await reply();
    present(100);
    present(200);
    // 2 打鍵目の Q は 1 打鍵目の P と同じ時刻。
    await answerPress(200);
    expect(lastRequest()).toMatchObject({ requestId: 'approach:200:100:left', timestamp: 100 });
    answer([pinkyAbove]);
    worker.emit(reply2('expected', 100, [clear]));
    source.onEnded();
    expect(onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([200, 100]);
    expect(onComplete.mock.calls[0][0].keystrokes.map((k) => k.isCorrectFinger)).toEqual([true, true]);
  });

  it('never exceeds the pending limit and resumes once per press frame', async () => {
    start([['KeyA', 200], ['KeyA', 500], ['KeyA', 800]]);
    await reply();
    let answered = 0;
    let decision: string | undefined;
    // 再開のたびに同期的に次のフレームを取る。
    controls.resume.mockImplementation(() => {
      decision = present(800).decision;
    });
    present(100);
    present(200);
    present(400);
    present(500);
    expect(present(800).decision).toBe('wait');
    const outstanding = () => worker.detects.length - answered;
    const respond = async (requestId: string, timestamp: number, hands: Tip[]) => {
      answered++;
      worker.emit(reply2(requestId, timestamp, hands));
      await flush();
      expect(outstanding()).toBeLessThanOrEqual(2);
    };
    await respond('expected', 200, [ambiguous]);
    await respond('other', 200, []);
    expect(controls.resume).not.toHaveBeenCalled();
    await respond('approach:200:100:left', 100, [pinkyAbove]);
    expect(controls.resume).toHaveBeenCalledOnce();
    expect(decision).toBe('capture');
    controls.resume.mockReset();
  });

  /** F (LeftIndex の芯 (5.25, 2.5) 付近) と J の両手にまたがる曖昧な打鍵。 */
  const acrossHands = async () => {
    const record = vi.spyOn(TypingSession.prototype, 'recordApproach');
    const run = start([['KeyG', 200]]);
    await reply();
    const before = present(100);
    present(200);
    const key = layout.keys.find((k) => k.label === 'G')!;
    const centre = { x: (key.x + 0.5) * 100, y: (key.y + 0.5) * 100 };
    worker.emit(reply2('expected', 200, [{ wristX: 300, tips: { 8: { x: centre.x - 70, y: centre.y } } }]));
    worker.emit(reply2('other', 200, [{ wristX: 900, tips: { 8: { x: centre.x + 70, y: centre.y } } }]));
    await flush();
    return { ...run, record, before };
  };

  it.each([false, true])('records once after both sides (first side fails: %s)', async (fails) => {
    const { record, before, onComplete } = await acrossHands();
    expect(lastRequest().requestId).toBe('approach:200:100:left');
    if (fails) {
      worker.emit({ type: 'DETECT_ERROR', error: 'boom', requestId: 'approach:200:100:left', timestamp: 100 });
    } else {
      answer([{ wristX: 300, tips: {} }]);
    }
    await flush();
    expect(lastRequest().requestId).toBe('approach:200:100:right');
    expect(record).not.toHaveBeenCalled();
    answer([{ wristX: 900, tips: {} }]);
    expect(record).toHaveBeenCalledOnce();
    expect(record.mock.calls[0][0].hands).toHaveLength(fails ? 1 : 2);
    expect(before.bitmaps[0].close).toHaveBeenCalledOnce();
    expect(controls.resume).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    source.onEnded();
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('ignores a late reply of an interrupted analysis', async () => {
    start([['KeyA', 100], ['KeyA', 400], ['KeyA', 700]]);
    await reply();
    present(100);
    present(400);
    worker.emit(reply2('approach:1:0:left', 0, [clear]));
    worker.emit({ type: 'DETECT_ERROR', error: 'boom', requestId: 'approach:1:0:left', timestamp: 0 });
    expect(source.decideFrame(700)).toBe('wait');
    expect(controls.resume).not.toHaveBeenCalled();
  });

  it('keeps a shared Q image until the last press frame that uses it', async () => {
    start([['KeyA', 190], ['KeyA', 200]]);
    await reply();
    const before = present(100);
    expect(before.regions).toEqual(['approach']);
    present(195);
    present(205);
    worker.emit(reply2('expected', 195, [clear]));
    expect(before.bitmaps[0].close).not.toHaveBeenCalled();
    worker.emit(reply2('expected', 205, [clear]));
    expect(before.bitmaps[0].close).toHaveBeenCalledOnce();
  });

  it('closes a Q image that arrives after nobody needs it', async () => {
    start([['KeyA', 200]]);
    await reply();
    const decision = source.decideFrame(100);
    expect(typeof decision).not.toBe('string');
    present(200);
    worker.emit(reply2('expected', 200, [clear]));
    const late = bitmap();
    source.onFrame(late, 100, 'approach');
    expect(late.close).toHaveBeenCalledOnce();
  });

  it('takes no Q image from the frame that is also the press frame', async () => {
    start([['KeyA', 200]]);
    await reply();
    expect(present(210).regions).toEqual(['expected', 'other']);
  });

  /** 接近量の切り出しを保留する。 */
  const deferCrop = async () => {
    let finish!: (image: ImageBitmap) => void;
    vi.mocked(createImageBitmap).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const run = start([['KeyA', 200]]);
    await reply();
    const before = present(100);
    present(200);
    await answerPress(200);
    const crop = bitmap();
    return { ...run, before, crop, finish: async () => { finish(crop); await flush(); } };
  };

  it('finalizes only after a pending crop has been inferred', async () => {
    const { onComplete, before, finish } = await deferCrop();
    source.onEnded();
    await vi.advanceTimersByTimeAsync(300);
    expect(onComplete).not.toHaveBeenCalled();
    expect(before.bitmaps[0].close).not.toHaveBeenCalled();
    await finish();
    answer([pinkyAbove]);
    await vi.advanceTimersByTimeAsync(100);
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({ isCorrectFinger: true });
  });

  it('sends nothing and leaks no image when cancelled during a crop', async () => {
    const { run, before, crop, finish } = await deferCrop();
    run.cancel();
    expect(before.bitmaps[0].close).not.toHaveBeenCalled();
    await finish();
    expect(worker.detects).toHaveLength(2);
    expect(crop.close).toHaveBeenCalledOnce();
    expect(before.bitmaps[0].close).toHaveBeenCalledOnce();
  });

  it('goes on without the approach when the crop fails', async () => {
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('no memory'));
    const { onComplete } = start([['KeyA', 200]]);
    await reply();
    present(100);
    present(200);
    await answerPress(200);
    expect(onError).not.toHaveBeenCalled();
    expect(controls.resume).toHaveBeenCalledOnce();
    source.onEnded();
    expect(onComplete.mock.calls[0][0].keystrokes[0]).toMatchObject({ undeterminedReason: 'ambiguous' });
  });

  it.each([0, -50, 50])('replays an approach decision to the same result (offset %d)', async (offset) => {
    const onReplayCapture = vi.fn<(fixture: ReplayFixture) => void>();
    const { onComplete } = start([['KeyA', 200]], onReplayCapture, offset);
    await reply();
    present(100 - offset);
    present(200 - offset);
    await answerPress(200 - offset);
    // 記録時は左右とも推論する。
    answer([pinkyAbove]);
    await flush();
    answer([]);
    source.onEnded();

    const data = onComplete.mock.calls[0][0];
    expect(data.keystrokes[0]).toMatchObject({ isCorrectFinger: true });
    const fixture = parseReplayFixture(JSON.parse(JSON.stringify(onReplayCapture.mock.calls[0][0])));
    expect(fixture.approachFrames).toMatchObject([{ keystrokeIndex: 0, timestamp: 100, pressTimestamp: 200 }]);
    expect(replaySession(fixture).keystrokes).toEqual(data.keystrokes);
  });
});

describe('analysis coverage', () => {
  const coverage = (onComplete: Mock<(data: SessionData) => void>) =>
    onComplete.mock.calls[0][0].analysisCoverage;

  it('counts every keystroke of an analyzed frame, with or without hands', async () => {
    const { onComplete } = start([['KeyA', 100], ['KeyA', 100], ['KeyA', 400]]);
    await reply(false);
    present(100);
    present(400);
    worker.emit(result('full', 100, 100, KEY_A));
    worker.emit(result('full', 400));
    source.onEnded();
    expect(coverage(onComplete)).toEqual({ totalKeystrokes: 3, processedKeystrokes: 3 });
  });

  it('leaves unreached keystrokes out', async () => {
    const { onComplete } = start([['KeyA', 100], ['KeyA', 5000]]);
    await reply();
    present(100);
    worker.emit(result('expected', 100, 100, KEY_A));
    source.onEnded();
    expect(coverage(onComplete)).toEqual({ totalKeystrokes: 2, processedKeystrokes: 1 });
  });

  it('counts a frame that fell back to the other hand once', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    worker.emit(result('expected', 100));
    worker.emit(result('other', 100, 100, KEY_A));
    source.onEnded();
    expect(coverage(onComplete)).toEqual({ totalKeystrokes: 1, processedKeystrokes: 1 });
  });

  it('does not count a failed detection', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    worker.emit({ type: 'DETECT_ERROR', error: 'boom', timestamp: 100, requestId: 'expected' });
    source.onEnded();
    expect(coverage(onComplete)).toEqual({ totalKeystrokes: 1, processedKeystrokes: 0 });
  });

  it('does not count a frame still pending at the finalize timeout', async () => {
    const { onComplete } = start();
    await reply();
    present(100);
    source.onEnded();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(coverage(onComplete)).toEqual({ totalKeystrokes: 1, processedKeystrokes: 0 });
  });

  it('reports interruption and recovery as statuses', async () => {
    start();
    await reply();
    source.onInterrupted?.();
    source.onResumed?.();
    expect(onProgress.mock.calls.flatMap(([p]) => p.status ?? []).slice(-2)).toEqual(['paused', 'analyzing']);
  });
});
