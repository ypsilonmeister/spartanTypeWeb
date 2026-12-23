/**
 * handTracker.worker against a mocked HandLandmarker: which detect method runs in which
 * running mode, message ordering, and bitmap ownership.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandRunningMode, WorkerRequest, WorkerResponse } from '../../infra/workerProtocol';

const landmarker = vi.hoisted(() => ({
  setOptions: vi.fn<(options: object) => Promise<void>>(),
  detect: vi.fn<(image: ImageBitmap) => object>(),
  detectForVideo: vi.fn<(image: ImageBitmap, timestamp: number) => object>(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: vi.fn(async () => ({})) },
  HandLandmarker: { createFromOptions: vi.fn(async () => landmarker) },
}));

const posted: WorkerResponse[] = [];
let scope: { onmessage?: (event: { data: WorkerRequest }) => void };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const send = (data: WorkerRequest) => scope.onmessage!({ data });
const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap;

async function setMode(runningMode: HandRunningMode, requestId: string = runningMode) {
  send({ type: 'SET_OPTIONS', numHands: runningMode === 'IMAGE' ? 1 : 2, runningMode, requestId });
  await flush();
}

async function detect(timestamp: number, image = bitmap()) {
  send({ type: 'DETECT', image, timestamp, requestId: `r${timestamp}` });
  await flush();
  return image;
}

async function load() {
  await import('../handTracker.worker');
}

async function init() {
  await load();
  send({ type: 'INIT' });
  await flush();
  posted.length = 0;
}

const videoTimestamps = () => landmarker.detectForVideo.mock.calls.map(([, timestamp]) => timestamp);

beforeEach(() => {
  vi.resetModules();
  posted.length = 0;
  scope = {};
  vi.stubGlobal('self', Object.assign(scope, { postMessage: (m: WorkerResponse) => posted.push(m) }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  landmarker.setOptions.mockReset().mockResolvedValue(undefined);
  landmarker.detect.mockReset().mockReturnValue({ landmarks: [] });
  landmarker.detectForVideo.mockReset().mockReturnValue({ landmarks: [] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('running mode', () => {
  it('uses detectForVideo with increasing timestamps after INIT', async () => {
    await init();
    await detect(100);
    await detect(50);
    expect(videoTimestamps()).toEqual([100, 101]);
    expect(landmarker.detect).not.toHaveBeenCalled();
  });

  it('uses only detect in IMAGE mode and echoes the request', async () => {
    await init();
    await setMode('IMAGE', 'switch-1');
    await detect(100);
    expect(landmarker.setOptions).toHaveBeenCalledWith({ numHands: 1, runningMode: 'IMAGE' });
    expect(landmarker.detect).toHaveBeenCalledOnce();
    expect(landmarker.detectForVideo).not.toHaveBeenCalled();
    expect(posted[0]).toMatchObject({
      type: 'SET_OPTIONS_RESULT', ok: true, numHands: 1, runningMode: 'IMAGE', requestId: 'switch-1',
    });
    expect(posted[1]).toMatchObject({ type: 'DETECT_RESULT', timestamp: 100, requestId: 'r100' });
  });

  it('returns to detectForVideo above the last VIDEO timestamp after restoring', async () => {
    await init();
    await detect(5000);
    await setMode('IMAGE');
    await detect(9000);
    await setMode('VIDEO');
    await detect(10);
    expect(videoTimestamps()).toEqual([5000, 5001]);
    expect(posted.at(-1)).toMatchObject({ type: 'DETECT_RESULT', timestamp: 10 });
  });

  it('replies with the request fields when not initialized', async () => {
    await load();
    await setMode('IMAGE', 'early');
    expect(posted).toEqual([
      expect.objectContaining({ ok: false, numHands: 1, runningMode: 'IMAGE', requestId: 'early' }),
    ]);
  });
});

describe('failed option change', () => {
  const failures = {
    throws: () => landmarker.setOptions.mockImplementationOnce(() => { throw new Error('nope'); }),
    rejects: () => landmarker.setOptions.mockRejectedValueOnce(new Error('nope')),
  };
  /** Makes the landmarker accept only the method of `mode`. */
  const actualMode = (mode: HandRunningMode) => {
    const wrong = () => { throw new Error('wrong mode'); };
    (mode === 'IMAGE' ? landmarker.detectForVideo : landmarker.detect).mockImplementation(wrong);
  };

  it.each([
    ['throws', 'IMAGE'], ['throws', 'VIDEO'], ['rejects', 'IMAGE'], ['rejects', 'VIDEO'],
  ] as const)('detects after setOptions %s leaving the mode %s', async (failure, mode) => {
    await init();
    failures[failure]();
    actualMode(mode);
    await setMode('IMAGE');
    expect(posted[0]).toMatchObject({ ok: false, error: 'nope' });
    const first = await detect(100);
    expect(posted[1]).toMatchObject({ type: 'DETECT_RESULT' });
    expect(first.close).toHaveBeenCalledOnce();
    // The working method is remembered.
    landmarker.detect.mockClear();
    landmarker.detectForVideo.mockClear();
    await detect(200);
    expect(landmarker.detect.mock.calls.length + landmarker.detectForVideo.mock.calls.length).toBe(1);
  });

  it('replies one error carrying the first failure when both methods throw', async () => {
    await init();
    failures.throws();
    await setMode('IMAGE');
    landmarker.detect.mockImplementation(() => { throw new Error('first'); });
    landmarker.detectForVideo.mockImplementation(() => { throw new Error('second'); });
    const image = await detect(100);
    expect(posted.slice(1)).toEqual([expect.objectContaining({ type: 'DETECT_ERROR', error: 'Error: first' })]);
    expect(image.close).toHaveBeenCalledOnce();
  });
});

describe('bitmaps', () => {
  it('are closed once on success and on error', async () => {
    await init();
    expect((await detect(100)).close).toHaveBeenCalledOnce();
    landmarker.detectForVideo.mockImplementation(() => { throw new Error('boom'); });
    const failed = await detect(200);
    expect(failed.close).toHaveBeenCalledOnce();
    expect(landmarker.detect).not.toHaveBeenCalled();
    expect(posted.at(-1)).toMatchObject({ type: 'DETECT_ERROR', requestId: 'r200' });
  });

  it('are closed once when uninitialised', async () => {
    await load();
    expect((await detect(100)).close).toHaveBeenCalledOnce();
    expect(posted).toEqual([expect.objectContaining({ type: 'DETECT_ERROR', requestId: 'r100' })]);
  });
});

describe('message order', () => {
  it('holds later messages until setOptions settles', async () => {
    await init();
    let release!: () => void;
    landmarker.setOptions.mockReturnValueOnce(new Promise<void>((resolve) => { release = resolve; }));
    await setMode('IMAGE', 'a');
    await detect(100);
    await setMode('VIDEO', 'b');
    expect(landmarker.setOptions).toHaveBeenCalledOnce();
    expect(landmarker.detect).not.toHaveBeenCalled();
    expect(posted).toEqual([]);

    release();
    await flush();
    expect(posted.map((m) => m.type)).toEqual(['SET_OPTIONS_RESULT', 'DETECT_RESULT', 'SET_OPTIONS_RESULT']);
    expect(landmarker.detect).toHaveBeenCalledOnce();
    expect(landmarker.detectForVideo).not.toHaveBeenCalled();
  });

  it('keeps processing after failures, including one that escapes a task', async () => {
    await init();
    landmarker.setOptions.mockRejectedValueOnce(new Error('nope'));
    await setMode('VIDEO');
    landmarker.detectForVideo.mockImplementationOnce(() => { throw new Error('boom'); });
    landmarker.detect.mockImplementationOnce(() => { throw new Error('boom'); });
    await detect(100);
    const broken = bitmap();
    vi.mocked(broken.close).mockImplementation(() => { throw new Error('close failed'); });
    await detect(200, broken);
    await detect(300);
    expect(posted.at(-1)).toMatchObject({ type: 'DETECT_RESULT', timestamp: 300 });
  });
});
