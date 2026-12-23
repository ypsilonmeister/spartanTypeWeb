/**
 * 打鍵の直後にカメラが提示した最初のフレームを 1 枚ずつ JPEG で保持する。推論はしない。
 * タイピングのスレッドで走るのは createImageBitmap だけで、描画とエンコードはワーカー。
 * 撮れなかったぶんは解析側がカバー率で判断して録画動画に落ちるので、例外は投げない。
 */
import type { KeystrokeStills } from '../types/session';
import type { EncodeStillRequest, StillEncoderResponse } from './stillEncoderProtocol';

/** requestVideoFrameCallback が来ないときに撮るまでの時間。 */
const CAPTURE_TIMEOUT_MS = 100;
/** 撮ってからエンコーダが返すまでの同時数。ビットマップは等倍なので上限が要る。 */
const MAX_IN_FLIGHT = 8;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;
const STOP_TIMEOUT_MS = 1000;

export interface KeystrokeStillRecorder {
  /** 記録した keydown ごとに 1 回。 */
  request(keystrokeIndex: number): void;
  /** 撮りかけを待ってから破棄する。静止画が無い・使えないときは null。 */
  stop(): Promise<KeystrokeStills | null>;
  dispose(): void;
}

interface Options {
  video: HTMLVideoElement;
  size: { width: number; height: number };
  sessionStartMs: number;
  createWorker?: () => Worker;
}

interface Capture {
  timestampMs: number;
  keystrokeIndices: number[];
  image: Blob | null;
  failed: boolean;
}

interface Armed {
  keystrokeIndices: number[];
  cancel: () => void;
}

// handTracker.worker と同じくクラシックワーカー (import は型だけ)。
const createEncoderWorker = () =>
  new Worker(new URL('../workers/stillEncoder.worker.ts', import.meta.url));

export function createKeystrokeStillRecorder({
  video,
  size,
  sessionStartMs,
  createWorker = createEncoderWorker,
}: Options): KeystrokeStillRecorder {
  const captures: Capture[] = [];
  const inFlight = new Map<number, Capture>();
  const stats = { skipped: 0, failed: 0, timeoutCaptures: 0 };
  let worker: Worker | null = null;
  let armed: Armed | null = null;
  let generation = 0;
  let nextId = 0;
  let totalBytes = 0;
  let dead = false;
  let stopping = false;
  let onIdle: (() => void) | null = null;

  const notifyIfIdle = () => {
    if (!armed && inFlight.size === 0) onIdle?.();
  };

  const disarm = () => {
    armed?.cancel();
    armed = null;
    generation++;
  };

  const dispose = () => {
    if (dead) return;
    dead = true;
    disarm();
    captures.length = 0;
    inFlight.clear();
    worker?.terminate();
    worker = null;
    onIdle?.();
  };

  const settleFailed = (id: number) => {
    const capture = inFlight.get(id);
    if (!capture) return;
    inFlight.delete(id);
    capture.failed = true;
    stats.failed++;
    notifyIfIdle();
  };

  const handleMessage = ({ data }: MessageEvent<StillEncoderResponse>) => {
    if (dead) return;
    if (data.type === 'READY') {
      if (!data.supported) dispose();
    } else if (data.type === 'ENCODE_FAILED') {
      settleFailed(data.id);
    } else {
      const capture = inFlight.get(data.id);
      if (!capture) return;
      inFlight.delete(data.id);
      totalBytes += data.image.size;
      if (totalBytes > MAX_TOTAL_BYTES) {
        console.warn('[Stills] Size limit reached; the recording will be analysed instead.');
        dispose();
        return;
      }
      capture.image = data.image;
      notifyIfIdle();
    }
  };

  const capture = (keystrokeIndices: number[]) => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      stats.failed++;
      return;
    }
    const timestampMs = performance.now() - sessionStartMs;
    const last = captures[captures.length - 1];
    // 解析は時刻を鍵にするので、粗い時計で進んでいなければ直前の 1 枚にまとめる。
    if (last && !last.failed && timestampMs <= last.timestampMs) {
      last.keystrokeIndices.push(...keystrokeIndices);
      return;
    }
    if (inFlight.size >= MAX_IN_FLIGHT) {
      stats.skipped++;
      return;
    }

    const id = nextId++;
    const record: Capture = { timestampMs, keystrokeIndices, image: null, failed: false };
    captures.push(record);
    inFlight.set(id, record);

    const onBitmap = (bitmap: ImageBitmap) => {
      // dispose や stop の時間切れの後に届いたものは閉じるだけ。
      if (!inFlight.has(id) || !worker) {
        bitmap.close();
        return;
      }
      try {
        const message: EncodeStillRequest = { type: 'ENCODE', id, bitmap, ...size };
        worker.postMessage(message, [bitmap]);
      } catch (err) {
        console.warn('[Stills] Could not send a frame to the encoder:', err);
        bitmap.close();
        settleFailed(id);
      }
    };
    try {
      createImageBitmap(video).then(onBitmap, () => settleFailed(id));
    } catch {
      settleFailed(id);
    }
  };

  const fire = (armedGeneration: number, timedOut: boolean) => {
    if (!armed || armedGeneration !== generation) return;
    const { keystrokeIndices } = armed;
    disarm();
    if (timedOut) stats.timeoutCaptures++;
    capture(keystrokeIndices);
    notifyIfIdle();
  };

  const arm = (keystrokeIndex: number) => {
    const current = generation;
    const onFrame = () => fire(current, false);
    let cancelFrame: () => void;
    if ('requestVideoFrameCallback' in video) {
      const handle = video.requestVideoFrameCallback(onFrame);
      cancelFrame = () => video.cancelVideoFrameCallback(handle);
    } else {
      const handle = requestAnimationFrame(onFrame);
      cancelFrame = () => cancelAnimationFrame(handle);
    }
    const timer = setTimeout(() => fire(current, true), CAPTURE_TIMEOUT_MS);
    armed = {
      keystrokeIndices: [keystrokeIndex],
      cancel: () => {
        cancelFrame();
        clearTimeout(timer);
      },
    };
  };

  try {
    worker = createWorker();
    worker.onmessage = handleMessage;
    worker.onerror = (event) => {
      console.warn('[Stills] Encoder worker failed:', event.message);
      dispose();
    };
    worker.onmessageerror = () => dispose();
  } catch (err) {
    console.warn('[Stills] Could not start the encoder worker:', err);
    dispose();
  }

  return {
    request(keystrokeIndex) {
      if (dead || stopping) return;
      if (armed) armed.keystrokeIndices.push(keystrokeIndex);
      else arm(keystrokeIndex);
    },

    async stop() {
      stopping = true;
      if (!dead && (armed || inFlight.size > 0)) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, STOP_TIMEOUT_MS);
          onIdle = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        onIdle = null;
      }
      if (dead) return null;

      // 時間切れで残ったぶんは失敗。
      stats.failed += inFlight.size + (armed ? 1 : 0);
      const items = captures
        .flatMap(({ timestampMs, keystrokeIndices, image }) =>
          image ? [{ timestampMs, keystrokeIndices, image }] : []
        )
        // エンコーダの返事の順に依存しないように時刻順へ並べる。
        .sort((a, b) => a.timestampMs - b.timestampMs);
      const result = items.length > 0 ? { ...size, items, stats: { ...stats } } : null;
      dispose();
      return result;
    },

    dispose,
  };
}
