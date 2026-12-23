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
const flush = () => vi.advanceTimersByTimeAsync(0);
const retryDelay = () => vi.advanceTimersByTimeAsync(500);

class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  set(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}
let page: FakeDocument;

/** A play() whose outcome the test decides later. It starts playback at once, like the real one. */
function deferPlay(video: FakeVideo) {
  let resolve: () => void = () => {};
  let reject: (error: unknown) => void = () => {};
  video.play.mockImplementationOnce(() => {
    video.paused = false;
    return new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  });
  return { resolve: () => resolve(), reject: (error: unknown) => reject(error) };
}

const abortError = () => new DOMException('interrupted by pause()', 'AbortError');

/** A pause nobody here asked for. */
function externalPause(video: FakeVideo) {
  video.paused = true;
  video.emit('pause');
}

function create(decide: () => FrameDecision, video: FakeVideo, expectedDurationSeconds?: number) {
  const handlers = {
    decideFrame: vi.fn<(timestampMs: number) => FrameDecision>(decide),
    onFrame: vi.fn(),
    onProgress: vi.fn(),
    onLoaded: vi.fn(),
    onEnded: vi.fn(),
    onError: vi.fn(),
    onInterrupted: vi.fn(),
    onResumed: vi.fn(),
  };
  const source = createVideoFrameSource({
    blob: new Blob(),
    video: video as unknown as HTMLVideoElement,
    canvas: { getContext: () => ({ drawImage: vi.fn() }) } as unknown as HTMLCanvasElement,
    playbackRate: 3,
    expectedDurationSeconds,
    ...handlers,
  });
  source.start();
  return { source, handlers, video: video as CallbackVideo };
}

async function setup(
  decide: () => FrameDecision,
  video: FakeVideo = new CallbackVideo(),
  expectedDurationSeconds?: number
) {
  const created = create(decide, video, expectedDurationSeconds);
  video.emit('loadeddata');
  await flush();
  return created;
}

beforeEach(() => {
  vi.useFakeTimers();
  page = new FakeDocument();
  vi.stubGlobal('document', page);
  vi.stubGlobal('createImageBitmap', vi.fn(() => Promise.resolve(bitmap)));
});

afterEach(() => {
  vi.useRealTimers();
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

describe('end detection', () => {
  it('finishes once on pause followed by ended at the natural end', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.currentTime = 10;
    video.ended = true;
    externalPause(video);
    video.emit('ended');
    await retryDelay();
    expect(handlers.onEnded).toHaveBeenCalledOnce();
    expect(video.play).toHaveBeenCalledOnce();
  });

  it('waits for a late ended event when the duration is infinite', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.duration = Infinity;
    video.currentTime = 10;
    externalPause(video);
    video.ended = true;
    video.emit('ended');
    await retryDelay();
    expect(handlers.onEnded).toHaveBeenCalledOnce();
    expect(video.play).toHaveBeenCalledOnce();
    expect(handlers.onInterrupted).not.toHaveBeenCalled();
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('ignores the retry play() that ended overtakes', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.duration = Infinity;
    externalPause(video);
    const retry = deferPlay(video);
    await retryDelay();
    video.ended = true;
    video.emit('ended');
    retry.resolve();
    await flush();
    expect(handlers.onEnded).toHaveBeenCalledOnce();
    expect(handlers.onResumed).not.toHaveBeenCalled();
  });

  it('finishes on a pause within 0.05 s of a finite duration', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.currentTime = 9.96;
    externalPause(video);
    expect(handlers.onEnded).toHaveBeenCalledOnce();
  });

  it('does not trust the expected duration', async () => {
    const video = new CallbackVideo();
    video.duration = Infinity;
    const { handlers } = await setup(() => 'skip', video, 8);
    video.currentTime = 9;
    externalPause(video);
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });
});

describe('external pauses', () => {
  it('resumes after 500 ms instead of ending when a frame callback sees the pause', async () => {
    const { handlers, video } = await setup(() => capture);
    video.paused = true;
    video.present(1);
    expect(handlers.onEnded).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(499);
    expect(video.play).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(video.play).toHaveBeenCalledTimes(2);
    expect(handlers.onInterrupted).toHaveBeenCalledOnce();
    expect(handlers.onResumed).toHaveBeenCalledOnce();
    expect(video.frameCallbacks).toHaveLength(1);
    video.present(2);
    expect(handlers.decideFrame).toHaveBeenCalledExactlyOnceWith(2000);
  });

  it('recovers when no frame callback follows the pause', async () => {
    const { handlers, video } = await setup(() => 'skip');
    externalPause(video);
    await retryDelay();
    expect(video.paused).toBe(false);
    expect(video.frameCallbacks).toHaveLength(1);
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });

  it('counts one pause once, however it is noticed', async () => {
    const video = new CallbackVideo();
    const first = deferPlay(video);
    const { handlers } = create(() => 'skip', video);
    video.emit('loadeddata');
    externalPause(video);
    first.reject(abortError());
    await flush();
    expect(vi.getTimerCount()).toBe(1);
    await retryDelay();
    expect(handlers.onInterrupted).toHaveBeenCalledOnce();
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('ignores a stale pause event after resuming', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.emit('pause');
    expect(vi.getTimerCount()).toBe(0);
    expect(handlers.onInterrupted).not.toHaveBeenCalled();
  });

  it('fails once after five attempts without progress and then stays quiet', async () => {
    const { handlers, video } = await setup(() => 'skip');
    video.present(1);
    for (let i = 0; i < 5; i++) {
      externalPause(video);
      await retryDelay();
      video.present(1);
    }
    expect(handlers.onError).not.toHaveBeenCalled();
    externalPause(video);
    expect(handlers.onError).toHaveBeenCalledOnce();
    const plays = video.play.mock.calls.length;
    page.set('hidden');
    page.set('visible');
    externalPause(video);
    await retryDelay();
    expect(video.play).toHaveBeenCalledTimes(plays);
    expect(handlers.onError).toHaveBeenCalledOnce();
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });

  it('resets the count when a frame advances', async () => {
    const { handlers, video } = await setup(() => 'skip');
    for (let i = 1; i <= 8; i++) {
      video.present(i);
      externalPause(video);
      await retryDelay();
    }
    expect(handlers.onError).not.toHaveBeenCalled();
  });
});

describe('visibility', () => {
  it('pauses while hidden and resumes with one outstanding frame request', async () => {
    const { handlers, video } = await setup(() => 'skip');
    page.set('hidden');
    expect(video.paused).toBe(true);
    expect(handlers.onInterrupted).toHaveBeenCalledOnce();
    page.set('visible');
    await flush();
    expect(video.paused).toBe(false);
    expect(handlers.onResumed).toHaveBeenCalledOnce();
    expect(video.frameCallbacks).toHaveLength(1);
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });

  it('does not play before the video has loaded', async () => {
    const video = new CallbackVideo();
    create(() => 'skip', video);
    page.set('hidden');
    page.set('visible');
    expect(video.play).not.toHaveBeenCalled();
    video.emit('loadeddata');
    await flush();
    expect(video.play).toHaveBeenCalledOnce();
    expect(video.playbackRate).toBe(3);
  });

  it('defers playback when loading while hidden', async () => {
    page.set('hidden');
    const { handlers, video } = await setup(() => 'skip');
    expect(handlers.onLoaded).toHaveBeenCalledBefore(handlers.onInterrupted);
    expect(video.play).not.toHaveBeenCalled();
    page.set('visible');
    await flush();
    expect(video.play).toHaveBeenCalledOnce();
  });

  it('cancels a pending retry and restarts the count', async () => {
    const { handlers, video } = await setup(() => 'skip');
    for (let i = 0; i < 5; i++) {
      externalPause(video);
      await retryDelay();
    }
    page.set('hidden');
    page.set('visible');
    await flush();
    externalPause(video);
    page.set('hidden');
    const plays = video.play.mock.calls.length;
    await retryDelay();
    expect(video.play).toHaveBeenCalledTimes(plays);
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('picks up a slot freed while hidden', async () => {
    let decision: FrameDecision = 'wait';
    const { source, handlers, video } = await setup(() => decision);
    video.present(1);
    page.set('hidden');
    decision = capture;
    source.resume();
    expect(handlers.decideFrame).toHaveBeenCalledOnce();
    page.set('visible');
    await flush();
    expect(handlers.onFrame).toHaveBeenCalledExactlyOnceWith(bitmap, 1000, 'full');
    expect(video.paused).toBe(false);
  });

  it('keeps waiting on return while the queue is still full', async () => {
    const { handlers, video } = await setup(() => 'wait');
    video.present(1);
    page.set('hidden');
    page.set('visible');
    await flush();
    expect(handlers.decideFrame).toHaveBeenCalledTimes(2);
    expect(video.paused).toBe(true);
    expect(video.play).toHaveBeenCalledOnce();
  });
});

describe('play() races', () => {
  it('ignores the late rejection of an attempt that hiding aborted', async () => {
    const video = new CallbackVideo();
    const first = deferPlay(video);
    const { handlers } = create(() => 'skip', video);
    video.emit('loadeddata');
    page.set('hidden');
    page.set('visible');
    await flush();
    first.reject(abortError());
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(video.frameCallbacks).toHaveLength(1);
  });

  it.each(['pause', 'hide'])('ignores an attempt that resolves after a later %s', async (how) => {
    const video = new CallbackVideo();
    const first = deferPlay(video);
    const { handlers } = create(() => 'skip', video);
    video.emit('loadeddata');
    if (how === 'pause') externalPause(video);
    else page.set('hidden');
    first.resolve();
    await flush();
    expect(handlers.onResumed).not.toHaveBeenCalled();
    expect(video.frameCallbacks).toHaveLength(0);
  });

  it('recovers from a current AbortError', async () => {
    const video = new CallbackVideo();
    const first = deferPlay(video);
    const { handlers } = create(() => 'skip', video);
    video.emit('loadeddata');
    video.paused = true;
    first.reject(abortError());
    await flush();
    await retryDelay();
    expect(video.frameCallbacks).toHaveLength(1);
    expect(handlers.onError).not.toHaveBeenCalled();
  });

  it('reports any other rejection', async () => {
    const video = new CallbackVideo();
    const first = deferPlay(video);
    const { handlers } = create(() => 'skip', video);
    video.emit('loadeddata');
    const error = new DOMException('blocked', 'NotAllowedError');
    first.reject(error);
    await flush();
    expect(handlers.onError).toHaveBeenCalledExactlyOnceWith(error);
    expect(video.paused).toBe(true);
  });
});

describe('terminal states', () => {
  it.each(['cancel', 'finish', 'fail'])('does nothing further after %s', async (how) => {
    let reject: (error: Error) => void = () => {};
    vi.stubGlobal('createImageBitmap', vi.fn(() => new Promise((_, r) => { reject = r; })));
    const { source, handlers, video } = await setup(() => capture);
    video.present(1);
    externalPause(video);
    if (how === 'cancel') source.cancel();
    else video.emit(how === 'finish' ? 'ended' : 'error');
    const errors = handlers.onError.mock.calls.length;
    const plays = video.play.mock.calls.length;
    page.set('hidden');
    page.set('visible');
    reject(new Error('late'));
    await retryDelay();
    expect(video.play).toHaveBeenCalledTimes(plays);
    expect(handlers.onError).toHaveBeenCalledTimes(errors);
    expect(handlers.onInterrupted).not.toHaveBeenCalled();
  });

  it.each(['ended', 'error'])('still unloads the video on cancel after %s', async (event) => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { source, video } = await setup(() => 'skip');
    const load = vi.spyOn(video, 'load');
    video.emit(event);
    source.cancel();
    expect(load).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
    revoke.mockRestore();
  });
});
