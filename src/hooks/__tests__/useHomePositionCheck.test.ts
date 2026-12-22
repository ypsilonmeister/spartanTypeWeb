import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = await vi.hoisted(async () => (await import('./reactStandIn')).createReactStandIn());
vi.mock('react', () => runtime);

import { useHomePositionCheck } from '../useHomePositionCheck';
import { resolveHomeAnchors } from '../../domain/homePositionCheck';
import type { TypingSession } from '../../domain/typingSession';
import type { DetectRequest, WorkerResponse } from '../../infra/workerProtocol';
import { parseKLE } from '../../utils/kleParser';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';

const layout = parseKLE(LAYOUT_PRESETS['us-standard'].data, false);
const tipsShifted = (dx: number) =>
  Object.fromEntries(
    resolveHomeAnchors(layout).map((a) => [
      `${a.hand}${a.finger}`,
      { x: a.target.x + dx, y: a.target.y },
    ])
  );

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
  reply(requestId = this.sent.at(-1)!.requestId, type = 'DETECT_RESULT') {
    const data = { type, requestId, timestamp: 0, results: { landmarks: [], handednesses: [] } };
    for (const l of [...this.listeners]) l({ data } as unknown as MessageEvent<WorkerResponse>);
  }
}

describe('useHomePositionCheck', () => {
  let worker: FakeWorker;
  let tips = tipsShifted(0);
  const mapHandsToTips = vi.fn(() => ({ mappedTips: tips, uiPointers: [] }));
  const engineRef = { current: null as TypingSession | null };
  const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 };
  const videoRef = { current: video as unknown as HTMLVideoElement };
  const bitmaps: { close: ReturnType<typeof vi.fn> }[] = [];
  const createBitmap = vi.fn(async () => {
    const image = { close: vi.fn() };
    bitmaps.push(image);
    return image;
  });
  const onShifted = vi.fn();
  let isWorkerReady = true;

  const render = () =>
    runtime.renderOnce(() =>
      useHomePositionCheck({
        layout,
        worker: worker as unknown as Worker,
        isWorkerReady,
        videoRef,
        engineRef,
        isMirrored: true,
        onShifted,
      })
    );
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const next = () => vi.advanceTimersByTimeAsync(400);
  const start = async () => {
    render().startHomeCheck();
    await flush();
  };
  /** 要求に順に応答して count 件のサンプルを渡す。 */
  const answer = async (count: number) => {
    for (let i = 0; i < count; i++) {
      worker.reply();
      await next();
    }
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.stubGlobal('createImageBitmap', createBitmap);
    runtime.reset();
    worker = new FakeWorker();
    tips = tipsShifted(0);
    isWorkerReady = true;
    engineRef.current = { mapHandsToTips } as unknown as TypingSession;
    Object.assign(video, { readyState: 2, videoWidth: 1280, videoHeight: 720 });
    bitmaps.length = 0;
    vi.clearAllMocks();
  });
  afterEach(() => {
    runtime.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps one request in flight', async () => {
    await start();
    await vi.advanceTimersByTimeAsync(2000);
    expect(worker.sent).toHaveLength(1);
    expect(render().homeCheck).toEqual({ status: 'checking' });
  });

  it('downscales to 640 px but maps with the video size', async () => {
    await start();
    expect(createBitmap).toHaveBeenLastCalledWith(video, { resizeWidth: 640, resizeHeight: 360 });
    worker.reply();
    expect(mapHandsToTips).toHaveBeenLastCalledWith([], 1280, 720, true);
  });

  it('never upscales', async () => {
    Object.assign(video, { videoWidth: 640, videoHeight: 480 });
    await start();
    expect(createBitmap).toHaveBeenLastCalledWith(video, undefined);
  });

  it.each([{ readyState: 1 }, { videoWidth: 0 }, { videoHeight: 0 }])(
    'does not capture with %o',
    async (state) => {
      Object.assign(video, state);
      await start();
      await vi.advanceTimersByTimeAsync(1200);
      expect(createBitmap).not.toHaveBeenCalled();
    }
  );

  it('ends as aligned after three good samples and stops requesting', async () => {
    await start();
    await answer(3);
    expect(render().homeCheck).toEqual({ status: 'aligned' });
    expect(worker.sent).toHaveLength(3);
    expect(worker.listeners.size).toBe(0);
  });

  it('loses only the sample on a detection error', async () => {
    await start();
    worker.reply(undefined, 'DETECT_ERROR');
    await next();
    await answer(3);
    expect(render().homeCheck).toEqual({ status: 'aligned' });
  });

  it.each(['keystroke', 'timeout'])('judges the received samples on %s', async (end) => {
    tips = tipsShifted(1);
    await start();
    await answer(3);
    expect(render().homeCheck).toEqual({ status: 'checking' });
    if (end === 'keystroke') render().finishHomeCheck();
    else await vi.advanceTimersByTimeAsync(10_000);
    expect(render().homeCheck).toEqual({ status: 'shifted', offsetU: 1 });
    expect(onShifted).toHaveBeenCalledOnce();
  });

  it('ignores a reply after the first keystroke and sends nothing more', async () => {
    await start();
    await answer(2);
    render().finishHomeCheck();
    worker.reply();
    await vi.advanceTimersByTimeAsync(2000);
    expect(render().homeCheck).toEqual({ status: 'unverified' });
    expect(mapHandsToTips).toHaveBeenCalledTimes(2);
    expect(worker.sent).toHaveLength(3);
  });

  it('is unverified while the worker is not ready', async () => {
    isWorkerReady = false;
    await start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(worker.sent).toHaveLength(0);
    expect(render().homeCheck).toEqual({ status: 'unverified' });
  });

  it('gives up without a toast on a camera mismatch', async () => {
    tips = tipsShifted(1);
    await start();
    await answer(3);
    render().abortHomeCheck();
    expect(render().homeCheck).toEqual({ status: 'unverified' });
    expect(onShifted).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'unmount'])('gives no verdict on %s', async (end) => {
    tips = tipsShifted(1);
    await start();
    await answer(3);
    if (end === 'cancel') {
      render().cancelHomeCheck();
      expect(render().homeCheck).toBeNull();
    } else {
      runtime.unmount();
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onShifted).not.toHaveBeenCalled();
    expect(worker.listeners.size).toBe(0);
  });

  it("does not let run 1's late reply free run 2's slot or add a sample", async () => {
    await start();
    const first = worker.sent[0].requestId;
    render().cancelHomeCheck();
    await start();
    expect(worker.sent).toHaveLength(2);
    expect(worker.sent[1].requestId).not.toBe(first);
    worker.reply(first);
    await next();
    expect(mapHandsToTips).not.toHaveBeenCalled();
    expect(worker.sent).toHaveLength(2);
  });

  it('ignores a reply once the session object was replaced', async () => {
    await start();
    engineRef.current = { mapHandsToTips } as unknown as TypingSession;
    worker.reply();
    expect(mapHandsToTips).not.toHaveBeenCalled();
  });

  it('closes a bitmap that is ready only after the run ended', async () => {
    render().startHomeCheck();
    render().cancelHomeCheck();
    await flush();
    expect(worker.sent).toHaveLength(0);
    expect(bitmaps[0].close).toHaveBeenCalledOnce();
  });
});
