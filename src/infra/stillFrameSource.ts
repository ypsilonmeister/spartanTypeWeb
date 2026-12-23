/**
 * 打鍵ごとの静止画を時刻順に解析へ供給する。videoFrameSource と同じ契約で、
 * 再生が無いので待つのは推論キューだけ。
 */
import type { KeystrokeStill, KeystrokeStills } from '../types/session';
import { noopAnalysisProfiler, type AnalysisProfiler } from './analysisProfiler';
import type { CaptureRegion, FrameSource, FrameSourceCallbacks } from './frameSource';

interface StillFrameSourceOptions extends FrameSourceCallbacks {
  stills: KeystrokeStills;
  canvas: HTMLCanvasElement;
  /** この 1 枚だけが読めなかった。供給は次の静止画へ進む。 */
  onFrameError: (timestampMs: number, error: unknown) => void;
  profiler?: AnalysisProfiler;
}

export function createStillFrameSource(options: StillFrameSourceOptions): FrameSource {
  const {
    stills,
    canvas,
    decideFrame,
    onFrame,
    onLoaded,
    onEnded,
    onError,
    onFrameError,
    profiler = noopAnalysisProfiler,
  } = options;

  let next = 0;
  let cancelled = false;
  let waiting = false;

  /** 1 回だけ復号し、全領域をまとめて 1 つのタスクで渡す。 */
  const deliver = async (still: KeystrokeStill, regions: CaptureRegion[]) => {
    const { timestampMs } = still;
    let decoded: ImageBitmap | null = null;
    try {
      const endDecodeSpan = profiler.span('decode.still');
      try {
        decoded = await createImageBitmap(still.image);
      } finally {
        endDecodeSpan();
      }
      if (cancelled) return;

      const image = decoded;
      profiler.count('frames.captured');
      const results = await Promise.allSettled(
        regions.map(async ({ rect }) => {
          profiler.count('frames.capturedRegions');
          return rect
            ? createImageBitmap(image, rect.x, rect.y, rect.width, rect.height)
            : createImageBitmap(image);
        })
      );
      // 補助の領域の失敗は、その領域を飛ばすだけにする。
      const failure = results.find(
        (result, i): result is PromiseRejectedResult => result.status === 'rejected' && !regions[i].optional
      );
      if (cancelled || failure) {
        for (const result of results) {
          if (result.status === 'fulfilled') result.value.close();
        }
        if (!cancelled && failure) onFrameError(timestampMs, failure.reason);
        return;
      }
      results.forEach((result, i) => {
        if (result.status === 'fulfilled') onFrame(result.value, timestampMs, regions[i].id);
      });
    } catch (error) {
      if (!cancelled) onFrameError(timestampMs, error);
    } finally {
      decoded?.close();
    }
  };

  const pump = async () => {
    while (next < stills.items.length) {
      if (cancelled) return;
      const still = stills.items[next];
      const decision = decideFrame(still.timestampMs);
      if (decision === 'wait') {
        waiting = true;
        profiler.count('frames.waitedForSlot');
        return;
      }
      next++;
      if (decision === 'skip') continue;
      await deliver(still, decision.regions);
    }
    if (!cancelled) onEnded();
  };

  const run = () => {
    pump().catch((error) => {
      if (!cancelled) onError(error);
    });
  };

  return {
    start: () => {
      if (cancelled) return;
      canvas.width = stills.width;
      canvas.height = stills.height;
      onLoaded(stills.width, stills.height);
      run();
    },
    resume: () => {
      if (!waiting || cancelled) return;
      waiting = false;
      run();
    },
    cancel: () => {
      cancelled = true;
    },
  };
}
