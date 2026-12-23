import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLatestFrameQueue } from '../latestFrameQueue';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeJob(id: string) {
  let resolve!: (image: ImageBitmap) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<ImageBitmap>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const image = { close: vi.fn() };
  const job = {
    requestId: id,
    context: id,
    current: true,
    capture: vi.fn(() => promise),
    isCurrent: () => job.current,
    send: vi.fn<(image: ImageBitmap) => void>(),
    onError: vi.fn<(error: unknown) => void>(),
  };
  return {
    job,
    image,
    captured: async () => {
      resolve(image as unknown as ImageBitmap);
      await flush();
    },
    failed: async () => {
      reject(new Error(id));
      await flush();
    },
  };
}

const setup = () => ({
  queue: createLatestFrameQueue<string>(),
  a: makeJob('a'),
  b: makeJob('b'),
  c: makeJob('c'),
});

afterEach(() => {
  vi.useRealTimers();
});

describe('createLatestFrameQueue', () => {
  it('sends only the newest of the jobs submitted while one is active', async () => {
    const { queue, a, b, c } = setup();
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    await b.captured();
    queue.submit(c.job);
    await c.captured();

    expect(b.image.close).toHaveBeenCalledTimes(1);
    expect(c.job.send).not.toHaveBeenCalled();
    expect(queue.settle('a')).toEqual({ context: 'a' });
    expect(c.job.send).toHaveBeenCalledTimes(1);
    expect(b.job.send).not.toHaveBeenCalled();
    expect(a.image.close).not.toHaveBeenCalled();
    expect(c.image.close).not.toHaveBeenCalled();
  });

  it('closes a replaced capture that resolves late', async () => {
    const { queue, a, b, c } = setup();
    queue.submit(a.job);
    queue.submit(b.job);
    queue.submit(c.job);
    await c.captured();
    await b.captured();
    await a.captured();

    expect(a.job.send).toHaveBeenCalledTimes(1);
    expect(b.image.close).toHaveBeenCalledTimes(1);
    expect(c.job.send).not.toHaveBeenCalled();
  });

  it('sends the waiting job when its capture resolves after settle', async () => {
    const { queue, a, b } = setup();
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    queue.settle('a');
    expect(b.job.send).not.toHaveBeenCalled();
    await b.captured();
    expect(b.job.send).toHaveBeenCalledTimes(1);
  });

  it('moves on after a capture failure', async () => {
    const { queue, a, b } = setup();
    queue.submit(a.job);
    queue.submit(b.job);
    await b.captured();
    await a.failed();

    expect(a.job.onError).toHaveBeenCalledTimes(1);
    expect(b.job.send).toHaveBeenCalledTimes(1);
  });

  it('closes the image and moves on after a send failure', async () => {
    const { queue, a, b } = setup();
    a.job.send.mockImplementation(() => {
      throw new Error('send');
    });
    queue.submit(a.job);
    queue.submit(b.job);
    await b.captured();
    await a.captured();

    expect(a.image.close).toHaveBeenCalledTimes(1);
    expect(a.job.onError).toHaveBeenCalledTimes(1);
    expect(b.job.send).toHaveBeenCalledTimes(1);
  });

  it('closes a job that is no longer current instead of sending it', async () => {
    const { queue, a, b } = setup();
    queue.submit(a.job);
    a.job.current = false;
    await a.captured();

    expect(a.image.close).toHaveBeenCalledTimes(1);
    expect(a.job.send).not.toHaveBeenCalled();
    expect(a.job.onError).not.toHaveBeenCalled();
    queue.submit(b.job);
    await b.captured();
    expect(b.job.send).toHaveBeenCalledTimes(1);
  });

  it('frees the slot only for the active, already sent request', async () => {
    const { queue, a, b } = setup();
    queue.submit(a.job);
    expect(queue.settle('a')).toBeNull();
    await a.captured();
    queue.submit(b.job);
    await b.captured();

    expect(queue.settle(undefined)).toBeNull();
    expect(queue.settle('b')).toBeNull();
    expect(b.job.send).not.toHaveBeenCalled();
    expect(queue.settle('a')).toEqual({ context: 'a' });
    expect(queue.settle('a')).toBeNull();
  });

  it('ignores a rejection from a replaced capture', async () => {
    const { queue, a, b, c } = setup();
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    queue.submit(c.job);
    await b.failed();
    await c.captured();

    expect(b.job.onError).not.toHaveBeenCalled();
    queue.settle('a');
    expect(c.job.send).toHaveBeenCalledTimes(1);
  });

  it('clears the waiting slot when the waiting capture fails', async () => {
    const { queue, a, b } = setup();
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    await b.failed();

    expect(b.job.onError).toHaveBeenCalledTimes(1);
    expect(queue.settle('a')).toEqual({ context: 'a' });
    expect(queue.settle('b')).toBeNull();
  });

  it('drops a stale ready job on promotion and goes idle', async () => {
    const { queue, a, b, c } = setup();
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    await b.captured();
    b.job.current = false;
    queue.settle('a');

    expect(b.image.close).toHaveBeenCalledTimes(1);
    expect(b.job.send).not.toHaveBeenCalled();
    queue.submit(c.job);
    await c.captured();
    expect(c.job.send).toHaveBeenCalledTimes(1);
  });

  it('reports a send failure on promotion and accepts the next job', async () => {
    const { queue, a, b, c } = setup();
    b.job.send.mockImplementation(() => {
      throw new Error('send');
    });
    queue.submit(a.job);
    await a.captured();
    queue.submit(b.job);
    await b.captured();
    queue.settle('a');

    expect(b.image.close).toHaveBeenCalledTimes(1);
    expect(b.job.onError).toHaveBeenCalledTimes(1);
    queue.submit(c.job);
    await c.captured();
    expect(c.job.send).toHaveBeenCalledTimes(1);
  });

  it('closes held and late bitmaps on dispose and then ignores submit', async () => {
    const { queue, a, b, c } = setup();
    queue.submit(a.job);
    queue.submit(b.job);
    queue.dispose();
    await a.captured();
    await b.captured();
    queue.submit(c.job);

    expect(a.image.close).toHaveBeenCalledTimes(1);
    expect(b.image.close).toHaveBeenCalledTimes(1);
    expect(a.job.send).not.toHaveBeenCalled();
    expect(c.job.capture).not.toHaveBeenCalled();

    const held = setup();
    held.queue.submit(held.a.job);
    await held.a.captured();
    held.queue.submit(held.b.job);
    await held.b.captured();
    held.queue.dispose();
    expect(held.b.image.close).toHaveBeenCalledTimes(1);
  });

  it('keeps the delay bounded at 6 keys/s with 190 ms inference', async () => {
    vi.useFakeTimers();
    const queue = createLatestFrameQueue<number>();
    let outstanding = 0;
    let maxOutstanding = 0;
    let busyUntil = 0;
    let maxDelay = 0;
    const processed: number[] = [];
    const images: { transferred: boolean; close: ReturnType<typeof vi.fn> }[] = [];

    for (let i = 0; i < 100; i++) {
      const submittedAt = Date.now();
      const image = { transferred: false, close: vi.fn() };
      images.push(image);
      queue.submit({
        requestId: `${i}`,
        context: i,
        capture: async () => image as unknown as ImageBitmap,
        isCurrent: () => true,
        send: () => {
          image.transferred = true;
          maxOutstanding = Math.max(maxOutstanding, ++outstanding);
          busyUntil = Math.max(busyUntil, Date.now()) + 190;
          setTimeout(() => {
            outstanding--;
            processed.push(queue.settle(`${i}`)!.context);
            maxDelay = Math.max(maxDelay, Date.now() - submittedAt);
          }, busyUntil - Date.now());
        },
        onError: () => {
          throw new Error('unexpected');
        },
      });
      await vi.advanceTimersByTimeAsync(167);
    }
    await vi.advanceTimersByTimeAsync(1000);

    expect(maxOutstanding).toBe(1);
    expect(maxDelay).toBeLessThanOrEqual(380);
    expect(processed.at(-1)).toBe(99);
    for (const image of images) {
      expect(Number(image.transferred) + image.close.mock.calls.length).toBe(1);
    }
  });
});
