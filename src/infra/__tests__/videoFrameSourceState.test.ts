import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVideoFrameSource, type FrameDecision } from '../videoFrameSource';

const capture: FrameDecision = { action: 'capture', regions: [{ id: 'full' }] };

class FakeVideo {
  currentTime = 0;
  duration = 10;
  videoWidth = 640;
  videoHeight = 480;
  width = 0;
  height = 0;
  playbackRate = 1;
  paused = true;
  ended = false;
  src = '';
  error: { code: number; message: string } | null = null;
  frameCallbacks: (() => void)[] = [];
  private listeners = new Map<string, (event?: unknown) => void>();
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  emit(type: string) {
    this.listeners.get(type)?.();
  }
  play = vi.fn(() => {
    this.paused = false;
    return Promise.resolve();
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  removeAttribute() {}
  load() {}
}

class CallbackVideo extends FakeVideo {
  requestVideoFrameCallback(callback: () => void) {
    this.frameCallbacks.push(callback);
    return this.frameCallbacks.length;
  }
  present(time: number) {
    this.currentTime = time;
    this.frameCallbacks.shift()?.();
  }
}

const bitmap = { close: vi.fn() };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup(decide: () => FrameDecision, video: FakeVideo = new CallbackVideo()) {
  const handlers = {
    decideFrame: vi.fn<(timestampMs: number) => FrameDecision>(decide),
    onFrame: vi.fn(),
    onProgress: vi.fn(),
    onLoaded: vi.fn(),
    onEnded: vi.fn(),
    onError: vi.fn(),
  };
  const source = createVideoFrameSource({
    blob: new Blob(),
    video: video as unknown as HTMLVideoElement,
    canvas: { getContext: () => ({ drawImage: vi.fn() }) } as unknown as HTMLCanvasElement,
    playbackRate: 3,
    ...handlers,
  });
  source.start();
  video.emit('loadeddata');
  await flush();
  return { source, handlers, video: video as CallbackVideo };
}

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(bitmap)));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('createVideoFrameSource', () => {
  it('pauses on wait without ending, then re-evaluates the same frame on resume', async () => {
    let decision: FrameDecision = 'wait';
    const { source, handlers, video } = await setup(() => decision);
    video.present(1);
    expect(video.paused).toBe(true);
    expect(video.frameCallbacks).toHaveLength(0);
    expect(handlers.onEnded).not.toHaveBeenCalled();

    source.resume();
    expect(handlers.decideFrame.mock.calls).toEqual([[1000], [1000]]);
    expect(video.paused).toBe(true);

    decision = capture;
    source.resume();
    await flush();
    expect(handlers.decideFrame).toHaveBeenCalledTimes(3);
    expect(handlers.onFrame).toHaveBeenCalledExactlyOnceWith(bitmap, 1000, 'full');
    expect(video.paused).toBe(false);
    expect(video.frameCallbacks).toHaveLength(1);
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });

  it('ignores resume when it is not waiting', async () => {
    const { source, handlers, video } = await setup(() => 'skip');
    video.present(1);
    source.resume();
    expect(handlers.decideFrame).toHaveBeenCalledOnce();
    expect(video.play).toHaveBeenCalledOnce();
  });

  it('reports ended once', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.ended = true;
    video.emit('ended');
    video.present(10);
    video.emit('ended');
    expect(handlers.onEnded).toHaveBeenCalledOnce();
  });

  it.each(['cancel', 'ended'])('closes a bitmap that resolves after %s', async (how) => {
    const { source, handlers, video } = await setup(() => capture);
    video.present(1);
    if (how === 'cancel') source.cancel();
    else video.emit('ended');
    await flush();
    expect(handlers.onFrame).not.toHaveBeenCalled();
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('falls back to requestAnimationFrame', async () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => callbacks.push(callback));
    const { handlers, video } = await setup(() => capture, new FakeVideo());
    video.currentTime = 2;
    callbacks.shift()?.();
    await flush();
    expect(handlers.onFrame).toHaveBeenCalledExactlyOnceWith(bitmap, 2000, 'full');
  });

  it.each(['cancel', 'ended'])('ignores rejections after %s', async (how) => {
    let reject: (error: Error) => void = () => {};
    vi.stubGlobal('createImageBitmap', vi.fn(() => new Promise((_, r) => { reject = r; })));
    const { source, handlers, video } = await setup(() => capture);
    video.present(1);
    if (how === 'cancel') source.cancel();
    else video.emit('ended');
    reject(new Error('video cleared'));
    await flush();
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: 4, message: '' }, 'Video error (code 4): no further detail'],
    [null, 'Video error: the recording could not be read.'],
  ])('turns a video error event into a readable Error', async (mediaError, message) => {
    const { handlers, video } = await setup(() => 'skip');
    video.error = mediaError;
    video.emit('error');
    expect(handlers.onError).toHaveBeenCalledExactlyOnceWith(new Error(message));
  });
});
