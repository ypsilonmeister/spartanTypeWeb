/**
 * runOfflineAnalysis with the real video frame source, so that a failing createImageBitmap
 * takes the same path as in the browser.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runOfflineAnalysis } from '../offlineAnalyzer';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { SessionData } from '../../types/session';
import type { WorkerRequest, WorkerResponse } from '../workerProtocol';

class FakeVideo {

  currentTime = 0;
  duration = 10;
  videoWidth = 1280;
  videoHeight = 720;
  width = 0;
  height = 0;
  playbackRate = 1;
  paused = true;
  ended = false;
  src = '';
  private listeners = new Map<string, () => void>();
  private frameCallback: (() => void) | null = null;
  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  emit(type: string) {
    this.listeners.get(type)?.();
  }
  requestVideoFrameCallback(callback: () => void) {
    this.frameCallback = callback;
    return 1;
  }
  present(timeMs: number) {
    this.currentTime = timeMs / 1000;
    const callback = this.frameCallback;
    this.frameCallback = null;
    callback?.();
  }
  play = vi.fn(async () => {
    this.paused = false;
  });
  pause = vi.fn(() => {
    this.paused = true;
  });
  removeAttribute() {}
  load() {}
}

class FakeWorker {
  detects: Extract<WorkerRequest, { type: 'DETECT' }>[] = [];
  private listener: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
  addEventListener(_: string, listener: (event: MessageEvent<WorkerResponse>) => void) {
    this.listener = listener;
  }
  removeEventListener() {
    this.listener = null;
  }
  switches: Extract<WorkerRequest, { type: 'SET_OPTIONS' }>[] = [];
  postMessage(message: WorkerRequest) {
    if (message.type === 'DETECT') this.detects.push(message);
    else if (message.type === 'SET_OPTIONS') this.switches.push(message);
  }
  emit(data: WorkerResponse) {
    this.listener?.({ data } as MessageEvent<WorkerResponse>);
  }
  /** 手が写っていない結果で、未応答の推論に答え続ける。 */
  async answerAll() {
    for (let i = 0; i < this.detects.length; i++) {
      const { requestId, timestamp } = this.detects[i];
      this.emit({
        type: 'DETECT_RESULT',
        requestId,
        timestamp,
        results: { landmarks: [], handednesses: [] } as never,
      });
      await flush();
    }
  }
}

const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
const drawImage = vi.fn();
const bitmap = () => ({ close: vi.fn() }) as unknown as ImageBitmap;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** 切り出し (video から) は成功し、canvas 全体の取り込みだけを差し替える。 */
const createBitmap = vi.fn<(source: unknown) => Promise<ImageBitmap>>();

async function start(times: number[], crop: boolean) {
  const video = new FakeVideo();
  const worker = new FakeWorker();
  const onComplete = vi.fn<(data: SessionData) => void>();
  const onError = vi.fn<(error: Error) => void>();
  runOfflineAnalysis({
    unanalyzedData: {
      blob: new Blob(),
      keystrokes: times.map((timestamp) => ({ timestamp, key: 'a', code: 'KeyA' })),
      homography: [0.01, 0, 0, 0, 0.01, 0, 0, 0, 1],
    },
    layout: parseKLE(US_60_STANDARD_DATA),
    worker: worker as unknown as Worker,
    video: video as unknown as HTMLVideoElement,
    canvas: canvas as unknown as HTMLCanvasElement,
    onProgress: () => {},
    onComplete,
    onError,
  });
  const { numHands, runningMode, requestId } = worker.switches[0];
  worker.emit({ type: 'SET_OPTIONS_RESULT', numHands, runningMode, requestId, ok: crop });
  await flush();
  video.emit('loadeddata');
  await flush();
  const present = async (timeMs: number) => {
    video.present(timeMs);
    await flush();
  };
  const end = async () => {
    await worker.answerAll();
    video.ended = true;
    video.emit('ended');
    await flush();
  };
  return { video, worker, onComplete, onError, present, end };
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  // フレームソースはタブの表示状態を見る。
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
  createBitmap.mockImplementation(async () => bitmap());
  vi.stubGlobal('createImageBitmap', createBitmap);
  drawImage.mockReset();
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const failCanvas = () => createBitmap.mockImplementation(async (source) => {
  if (source === canvas) throw new Error('no memory');
  return bitmap();
});

describe('capture of the frame before a keystroke fails', () => {
  it.each([false, true])('completes without the approach (crop: %s)', async (crop) => {
    const run = await start([200], crop);
    createBitmap.mockRejectedValueOnce(new Error('no memory'));
    await run.present(100);
    expect(run.onError).not.toHaveBeenCalled();
    expect(run.video.pause).not.toHaveBeenCalled();
    await run.present(200);
    await run.end();
    expect(run.onError).not.toHaveBeenCalled();
    expect(run.onComplete).toHaveBeenCalledOnce();
    expect(run.onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([200]);
  });

  it('also when drawing the video throws', async () => {
    const run = await start([200], false);
    drawImage.mockImplementationOnce(() => {
      throw new Error('draw failed');
    });
    await run.present(100);
    await run.present(200);
    await run.end();
    expect(run.onError).not.toHaveBeenCalled();
    expect(run.onComplete).toHaveBeenCalledOnce();
  });

  it('still processes the press region of the same frame', async () => {
    // 200ms のフレームは 1 打鍵目の P で、2 打鍵目の Q でもある。
    const run = await start([200, 300], true);
    failCanvas();
    await run.present(200);
    expect(run.worker.detects).toMatchObject([{ requestId: 'expected', timestamp: 200 }]);
    await run.present(300);
    await run.end();
    expect(run.onError).not.toHaveBeenCalled();
    expect(run.onComplete.mock.calls[0][0].frames.map((f) => f.timestamp)).toEqual([200, 300]);
  });

  it('still fails the analysis when a press image cannot be captured', async () => {
    const run = await start([200], false);
    failCanvas();
    await run.present(200);
    expect(run.onError).toHaveBeenCalledExactlyOnceWith(new Error('no memory'));
    expect(run.onComplete).not.toHaveBeenCalled();
  });
});
