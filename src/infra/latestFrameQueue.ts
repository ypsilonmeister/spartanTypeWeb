/**
 * 処理中 1 件 + 待ち 1 件だけを持つフレーム送信キュー。
 * 待ち行列が埋まっていれば古い方を捨てて、最新の打鍵を残す。
 * ImageBitmap の所有権はここで管理し、送らなかったものは必ず close する。
 */
export interface FrameJob<T> {
  requestId: string;
  /** Caller data, handed back by settle. */
  context: T;
  capture: () => Promise<ImageBitmap>;
  /** False once the session or keystroke is gone. */
  isCurrent: () => boolean;
  /** Transfers the image. If it throws, the queue closes the image. */
  send: (image: ImageBitmap) => void;
  onError: (error: unknown) => void;
}

export interface LatestFrameQueue<T> {
  submit(job: FrameJob<T>): void;
  /** Frees the slot and returns the active job's context, or null if requestId is not active. */
  settle(requestId: string | undefined): { context: T } | null;
  dispose(): void;
}

interface Slot<T> {
  job: FrameJob<T>;
  /** Captured but not yet sent. */
  bitmap: ImageBitmap | null;
  sent: boolean;
}

export function createLatestFrameQueue<T>(): LatestFrameQueue<T> {
  let active: Slot<T> | null = null;
  let waiting: Slot<T> | null = null;
  let disposed = false;

  /** Frees the active slot and promotes the waiting job. */
  const advance = () => {
    active = waiting;
    waiting = null;
    trySend();
  };

  /** Sends the active job if its bitmap is ready. */
  const trySend = () => {
    const slot = active;
    const bitmap = slot?.bitmap;
    if (!slot || !bitmap) return;
    slot.bitmap = null;

    if (!slot.job.isCurrent()) {
      bitmap.close();
      advance();
      return;
    }

    slot.sent = true;
    try {
      slot.job.send(bitmap);
    } catch (error) {
      bitmap.close();
      advance();
      slot.job.onError(error);
    }
  };

  const startCapture = (slot: Slot<T>) => {
    slot.job.capture().then(
      (bitmap) => {
        if (slot !== active && slot !== waiting) {
          bitmap.close();
          return;
        }
        slot.bitmap = bitmap;
        if (slot === active) trySend();
      },
      (error) => {
        if (slot === active) advance();
        else if (slot === waiting) waiting = null;
        else return;
        slot.job.onError(error);
      }
    );
  };

  return {
    submit(job) {
      if (disposed) return;
      const slot: Slot<T> = { job, bitmap: null, sent: false };
      if (active) {
        waiting?.bitmap?.close();
        waiting = slot;
      } else {
        active = slot;
      }
      startCapture(slot);
    },

    settle(requestId) {
      if (!active?.sent || active.job.requestId !== requestId) return null;
      const { context } = active.job;
      advance();
      return { context };
    },

    dispose() {
      disposed = true;
      active?.bitmap?.close();
      waiting?.bitmap?.close();
      active = null;
      waiting = null;
    },
  };
}
