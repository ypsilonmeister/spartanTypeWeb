import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKeystrokeStillRecorder } from '../keystrokeStillRecorder';
import type { EncodeStillRequest, StillEncoderResponse } from '../stillEncoderProtocol';

class FakeWorker {
  requests: EncodeStillRequest[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent<StillEncoderResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage(message: EncodeStillRequest) {
    this.requests.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: StillEncoderResponse) {
    this.onmessage?.({ data } as MessageEvent<StillEncoderResponse>);
  }
  encode(index: number, size = 10) {
    const image = { size } as Blob;
    this.emit({ type: 'ENCODED', id: this.requests[index].id, image });
    return image;
  }
}

class FakeVideo {
  readyState = 4;
  callbacks = new Map<number, () => void>();
  private handle = 0;
  requestVideoFrameCallback(callback: () => void) {
    this.callbacks.set(++this.handle, callback);
    return this.handle;
  }
  cancelVideoFrameCallback(handle: number) {
    this.callbacks.delete(handle);
  }
  present() {
    const pending = [...this.callbacks.values()];
    this.callbacks.clear();
    pending.forEach((callback) => callback());
  }
}

let worker: FakeWorker;
let video: FakeVideo;
let now: number;
let bitmaps: { close: ReturnType<typeof vi.fn> }[];
let createBitmap: ReturnType<typeof vi.fn>;

const SIZE = { width: 960, height: 540 };
const flush = () => vi.advanceTimersByTimeAsync(0);
const create = (source: object = video) =>
  createKeystrokeStillRecorder({
    video: source as HTMLVideoElement,
    size: SIZE,
    sessionStartMs: 1000,
    createWorker: () => worker as unknown as Worker,
  });

/** A keydown followed by the next camera frame. */
async function capture(recorder: ReturnType<typeof create>, index: number) {
  now += 100;
  recorder.request(index);
  video.present();
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  worker = new FakeWorker();
  video = new FakeVideo();
  now = 1000;
  bitmaps = [];
  createBitmap = vi.fn(async () => {
    const bitmap = { close: vi.fn() };
    bitmaps.push(bitmap);
    return bitmap;
  });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('createImageBitmap', createBitmap);
  vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('capture', () => {
  it('takes the first frame presented after the keydown', async () => {
    const recorder = create();
    recorder.request(0);
    expect(createBitmap).not.toHaveBeenCalled();
    now = 1033;
    video.present();
    await flush();
    expect(worker.requests[0]).toMatchObject({ type: 'ENCODE', ...SIZE });
    const image = worker.encode(0);
    await expect(recorder.stop()).resolves.toEqual({
      ...SIZE,
      items: [{ timestampMs: 33, keystrokeIndices: [0], image }],
      stats: { skipped: 0, failed: 0, timeoutCaptures: 0 },
    });
    expect(worker.terminated).toBe(true);
  });

  it('shares one frame between keydowns that arrive before it', async () => {
    const recorder = create();
    recorder.request(0);
    recorder.request(1);
    recorder.request(2);
    video.present();
    await flush();
    worker.encode(0);
    const stills = await recorder.stop();
    expect(stills?.items.map((s) => s.keystrokeIndices)).toEqual([[0, 1, 2]]);
  });

  it('uses the next animation frame without requestVideoFrameCallback', async () => {
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const recorder = create({ readyState: 4 });
    recorder.request(0);
    frames[0]();
    await flush();
    expect(worker.requests).toHaveLength(1);
  });

  it('counts a video without a current frame as failed', async () => {
    const recorder = create();
    await capture(recorder, 0);
    worker.encode(0);
    video.readyState = 1;
    await capture(recorder, 1);
    expect((await recorder.stop())?.stats.failed).toBe(1);
  });
});

describe('timer and frame callback', () => {
  it('captures once when the frame comes first', async () => {
    const recorder = create();
    recorder.request(0);
    const late = [...video.callbacks.values()][0];
    video.present();
    await vi.advanceTimersByTimeAsync(200);
    late();
    await flush();
    expect(createBitmap).toHaveBeenCalledOnce();
  });

  it('captures once when the timer comes first, and counts it', async () => {
    const recorder = create();
    recorder.request(0);
    const late = [...video.callbacks.values()][0];
    await vi.advanceTimersByTimeAsync(100);
    expect(video.callbacks.size).toBe(0);
    late();
    await flush();
    expect(createBitmap).toHaveBeenCalledOnce();
    worker.encode(0);
    expect((await recorder.stop())?.stats.timeoutCaptures).toBe(1);
  });

  it('does not extend the timer on further keydowns', async () => {
    const recorder = create();
    recorder.request(0);
    await vi.advanceTimersByTimeAsync(60);
    recorder.request(1);
    await vi.advanceTimersByTimeAsync(40);
    expect(createBitmap).toHaveBeenCalledOnce();
  });

  it.each([0, -5])('merges into the last still when the clock moved %i ms', async (step) => {
    const recorder = create();
    await capture(recorder, 0);
    now += step;
    recorder.request(1);
    video.present();
    await flush();
    expect(worker.requests).toHaveLength(1);
    // The record is still with the encoder: the merge must reach it.
    worker.encode(0);
    expect((await recorder.stop())?.items.map((s) => s.keystrokeIndices)).toEqual([[0, 1]]);
  });

  it('returns ascending timestamps when the encoder replies out of order', async () => {
    const recorder = create();
    await capture(recorder, 0);
    await capture(recorder, 1);
    worker.encode(1);
    worker.encode(0);
    expect((await recorder.stop())?.items.map((s) => s.timestampMs)).toEqual([100, 200]);
  });
});

describe('limits and failures', () => {
  it('skips captures beyond 8 in flight', async () => {
    const recorder = create();
    for (let i = 0; i < 10; i++) await capture(recorder, i);
    expect(worker.requests).toHaveLength(8);
    worker.requests.forEach((_, i) => worker.encode(i));
    const stills = await recorder.stop();
    expect(stills?.items).toHaveLength(8);
    expect(stills?.stats.skipped).toBe(2);
  });

  it('counts bitmap, send and encoder errors as failed', async () => {
    const recorder = create();
    createBitmap.mockRejectedValueOnce(new Error('no bitmap'));
    await capture(recorder, 0);
    worker.postMessage = () => {
      throw new Error('DataCloneError');
    };
    await capture(recorder, 1);
    expect(bitmaps[0].close).toHaveBeenCalled();
    worker.postMessage = FakeWorker.prototype.postMessage;
    await capture(recorder, 2);
    worker.emit({ type: 'ENCODE_FAILED', id: worker.requests[0].id });
    await capture(recorder, 3);
    worker.encode(1);
    const stills = await recorder.stop();
    expect(stills?.stats.failed).toBe(3);
    expect(stills?.items.map((s) => s.keystrokeIndices)).toEqual([[3]]);
  });

  it('gives up at the size limit and ignores later keydowns', async () => {
    const recorder = create();
    await capture(recorder, 0);
    await capture(recorder, 1);
    recorder.request(2);
    worker.encode(0, 150 * 1024 * 1024);
    worker.encode(1, 51 * 1024 * 1024);
    expect(worker.terminated).toBe(true);
    expect(video.callbacks.size).toBe(0);
    recorder.request(3);
    expect(video.callbacks.size).toBe(0);
    await expect(recorder.stop()).resolves.toBeNull();
  });

  it.each([
    ['missing features', () => worker.emit({ type: 'READY', supported: false })],
    ['a worker error', () => worker.onerror?.({ message: 'x' } as ErrorEvent)],
  ])('returns null after %s', async (_, break_) => {
    const recorder = create();
    await capture(recorder, 0);
    break_();
    expect(worker.terminated).toBe(true);
    await expect(recorder.stop()).resolves.toBeNull();
  });

  it('returns null when the worker cannot start', async () => {
    const recorder = createKeystrokeStillRecorder({
      video: video as unknown as HTMLVideoElement,
      size: SIZE,
      sessionStartMs: 0,
      createWorker: () => {
        throw new Error('blocked');
      },
    });
    recorder.request(0);
    expect(video.callbacks.size).toBe(0);
    await expect(recorder.stop()).resolves.toBeNull();
  });
});

describe('shutdown', () => {
  it('waits for the armed capture and its encoding', async () => {
    const recorder = create();
    recorder.request(0);
    const done = recorder.stop();
    now = 1020;
    video.present();
    await flush();
    worker.encode(0);
    expect((await done)?.items).toHaveLength(1);
  });

  it('counts what is unfinished after 1 s as failed and closes late bitmaps', async () => {
    const recorder = create();
    await capture(recorder, 0);
    worker.encode(0);
    let resolveLate!: (bitmap: unknown) => void;
    createBitmap.mockReturnValueOnce(new Promise((resolve) => (resolveLate = resolve)));
    await capture(recorder, 1);
    const done = recorder.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect((await done)?.stats.failed).toBe(1);
    const late = { close: vi.fn() };
    resolveLate(late);
    await flush();
    expect(late.close).toHaveBeenCalled();
    expect(worker.requests).toHaveLength(1);
  });

  it('closes a bitmap that arrives after dispose and ignores late replies', async () => {
    const recorder = create();
    now += 10;
    recorder.request(0);
    video.present();
    recorder.dispose();
    await flush();
    expect(bitmaps[0].close).toHaveBeenCalled();
    expect(worker.requests).toHaveLength(0);
    expect(() => worker.emit({ type: 'ENCODED', id: 0, image: new Blob() })).not.toThrow();
  });
});
