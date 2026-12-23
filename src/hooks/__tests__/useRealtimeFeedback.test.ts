import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = await vi.hoisted(async () => (await import('./reactStandIn')).createReactStandIn());
vi.mock('react', () => runtime);

import { useRealtimeFeedback } from '../useRealtimeFeedback';
import type { TypingSession } from '../../domain/typingSession';
import type { DetectRequest, WorkerResponse } from '../../infra/workerProtocol';
import type { KeystrokeLog } from '../../types/session';

class FakeWorker {
  listeners = new Set<(e: MessageEvent<WorkerResponse>) => void>();
  sent: DetectRequest[] = [];
  addEventListener(_: string, l: (e: MessageEvent<WorkerResponse>) => void) {
    this.listeners.add(l);
  }
  removeEventListener(_: string, l: (e: MessageEvent<WorkerResponse>) => void) {
    this.listeners.delete(l);
  }
  postMessage(message: DetectRequest) {
    this.sent.push(message);
  }
  reply(type = 'DETECT_RESULT', requestId = this.sent.at(-1)!.requestId) {
    const data = { type, requestId, timestamp: 0, results: { landmarks: [], handednesses: [] } };
    for (const l of [...this.listeners]) l({ data } as unknown as MessageEvent<WorkerResponse>);
  }
}

function fakeSession() {
  const keystrokes: KeystrokeLog[] = [];
  const frames: unknown[] = [];
  const session = {
    isSessionActive: true,
    keystrokes,
    getKeystrokeByIndex: (i: number) => keystrokes[i] ?? null,
    getFrames: () => frames,
    processFrame: vi.fn((...args: unknown[]) => {
      frames.push(args);
    }),
    analyzeKeystrokeRealtime: vi.fn(() => ({
      isCorrectFinger: true,
      expectedFinger: 'LeftPinky',
      predictedFinger: 'LeftPinky',
    })),
  };
  return session;
}

describe('useRealtimeFeedback', () => {
  let worker: FakeWorker;
  let session: ReturnType<typeof fakeSession>;
  let now = 0;
  const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 };
  const videoRef = { current: video as unknown as HTMLVideoElement };
  const engineRef = { current: null as TypingSession | null };
  const sessionStartRef = { current: 0 };
  const createBitmap = vi.fn(async () => ({ close: vi.fn() }));
  let props = { isMirrored: true, isWorkerReady: true, analysisMode: 'realtime' as 'realtime' | 'offline' };

  const render = () =>
    runtime.renderOnce(() =>
      useRealtimeFeedback({
        ...props,
        worker: worker as unknown as Worker,
        videoRef,
        engineRef,
        sessionStartRef,
      })
    );
  const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const use = (next: ReturnType<typeof fakeSession>) => {
    session = next;
    engineRef.current = next as unknown as TypingSession;
  };
  const type = async (key: string) => {
    const index = session.keystrokes.push({ key, code: `Key${key}`, timestamp: now }) - 1;
    render().captureRealtimeFrame(index);
    await flush();
  };
  const feedback = () => render().realtimeFeedback;

  beforeEach(() => {
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.stubGlobal('createImageBitmap', createBitmap);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    runtime.reset();
    now = 0;
    worker = new FakeWorker();
    use(fakeSession());
    props = { isMirrored: true, isWorkerReady: true, analysisMode: 'realtime' };
    Object.assign(video, { readyState: 2, videoWidth: 1280, videoHeight: 720 });
    vi.clearAllMocks();
    render();
  });
  afterEach(() => {
    runtime.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sends one request for a burst and releases the newest keystroke on reply', async () => {
    await type('A');
    await type('B');
    await type('C');
    expect(worker.sent).toHaveLength(1);
    worker.reply();
    expect(worker.sent).toHaveLength(2);
    expect(worker.sent[1].keystrokeIndex).toBe(2);
    expect(feedback()).toMatchObject({ key: 'A', verdict: 'correct' });
  });

  it('maps with the source size, capture time and keystroke index', async () => {
    now = 123;
    await type('A');
    now = 999;
    worker.reply();
    expect(createBitmap).toHaveBeenCalledWith(video, { resizeWidth: 640, resizeHeight: 360 });
    expect(session.processFrame).toHaveBeenCalledWith([], 123, 1280, 720, true, 0);
  });

  it.each(['DETECT_ERROR', 'inactive session'])('frees the slot after %s', async (kind) => {
    await type('A');
    if (kind === 'inactive session') session.isSessionActive = false;
    worker.reply(kind === 'DETECT_ERROR' ? kind : undefined);
    session.isSessionActive = true;
    await type('B');
    expect(worker.sent).toHaveLength(2);
  });

  it('does not apply an earlier session response to the same index', async () => {
    await type('A');
    const old = session;
    use(fakeSession());
    await type('B');
    worker.reply();
    expect(old.processFrame).not.toHaveBeenCalled();
    expect(session.processFrame).not.toHaveBeenCalled();
    expect(worker.sent).toHaveLength(2);
  });

  it('ignores home check responses', async () => {
    await type('A');
    await type('B');
    worker.reply('DETECT_RESULT', 'home-check:1');
    expect(worker.sent).toHaveLength(1);
    expect(session.processFrame).not.toHaveBeenCalled();
  });

  it('disposes the queue when the worker changes', async () => {
    await type('A');
    await type('B');
    const old = worker;
    worker = new FakeWorker();
    render();
    expect(old.listeners.size).toBe(0);
    await type('C');
    expect(old.sent).toHaveLength(1);
    expect(worker.sent).toHaveLength(1);
  });

  it.each([
    { isMirrored: false },
    { isWorkerReady: false },
    { analysisMode: 'offline' as const },
  ])('keeps the queue when %o changes in flight', async (change) => {
    await type('A');
    Object.assign(props, change);
    render();
    expect(worker.listeners.size).toBe(1);
    worker.reply();
    expect(session.processFrame).toHaveBeenCalledWith([], 0, 1280, 720, true, 0);
    props = { isMirrored: true, isWorkerReady: true, analysisMode: 'realtime' };
    render();
    await type('B');
    expect(worker.sent).toHaveLength(2);
  });

  it.each([{ videoWidth: 0 }, { videoHeight: 0 }])('reports unknown with %o', async (size) => {
    Object.assign(video, size);
    await type('A');
    expect(createBitmap).not.toHaveBeenCalled();
    expect(worker.sent).toHaveLength(0);
    expect(feedback()).toEqual({ key: 'A', verdict: 'unknown' });
  });

  it('shows a DETECT_ERROR only for the newest keystroke', async () => {
    await type('A');
    await type('B');
    worker.reply('DETECT_ERROR');
    expect(feedback()).toBeNull();
    worker.reply('DETECT_ERROR');
    expect(feedback()).toEqual({ key: 'B', verdict: 'unknown' });
  });

  it('shows a capture failure only for the newest keystroke', async () => {
    createBitmap.mockRejectedValueOnce(new Error('capture'));
    session.keystrokes.push({ key: 'A', code: 'KeyA', timestamp: 0 });
    session.keystrokes.push({ key: 'B', code: 'KeyB', timestamp: 0 });
    render().captureRealtimeFrame(0);
    await flush();
    expect(feedback()).toBeNull();

    createBitmap.mockRejectedValueOnce(new Error('capture'));
    render().captureRealtimeFrame(1);
    await flush();
    expect(feedback()).toEqual({ key: 'B', verdict: 'unknown' });
  });

  it('keeps a newer unknown over an older success but records the frame', async () => {
    await type('A');
    createBitmap.mockRejectedValueOnce(new Error('capture'));
    await type('B');
    expect(feedback()).toEqual({ key: 'B', verdict: 'unknown' });
    worker.reply();
    expect(feedback()).toEqual({ key: 'B', verdict: 'unknown' });
    expect(session.processFrame).toHaveBeenCalledTimes(1);
  });
});
