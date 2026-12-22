import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react', () => ({
  useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  useEffect: () => {},
  useRef: <T>(initialValue: T) => ({ current: initialValue }),
}));

import { useSessionRecorder } from '../useSessionRecorder';

interface MockMediaRecorderInstance {
  state: 'inactive' | 'recording' | 'paused';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null;
  onstart: (() => void) | null;
  onerror: ((event: Event & { error?: unknown }) => void) | null;
  onstop: (() => void) | null;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

describe('useSessionRecorder', () => {
  let latestRecorder: MockMediaRecorderInstance | null = null;
  let trackStop: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    latestRecorder = null;
    trackStop = vi.fn();

    class MockMediaRecorder implements MockMediaRecorderInstance {
      static isTypeSupported = vi.fn(() => true);
      state: 'inactive' | 'recording' | 'paused' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstart: (() => void) | null = null;
      onerror: ((event: Event & { error?: unknown }) => void) | null = null;
      onstop: (() => void) | null = null;
      start = vi.fn(() => {
        this.state = 'recording';
        queueMicrotask(() => {
          this.onstart?.();
        });
      });
      stop = vi.fn();

      constructor(_stream: MediaStream, options?: MediaRecorderOptions) {
        if (options?.mimeType) {
          this.mimeType = options.mimeType;
        }
        registerRecorder(this);
      }
    }

    const registerRecorder = (instance: MockMediaRecorderInstance) => {
      latestRecorder = instance;
    };

    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
    vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function useSetupRecorder() {
    const videoRef = {
      current: {
        videoWidth: 640,
        videoHeight: 480,
        readyState: 2,
      } as unknown as HTMLVideoElement,
    };

    const hook = useSessionRecorder({ videoRef });
    (hook.recordingCanvasRef as { current: HTMLCanvasElement | null }).current = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage: vi.fn() })),
      captureStream: vi.fn(() => ({
        getTracks: () => [{ stop: trackStop }],
      })),
    } as unknown as HTMLCanvasElement;

    return hook;
  }

  it('resolves with recorded Blob on normal stop', async () => {
    const { startOfflineRecording, stopOfflineRecording } = useSetupRecorder();
    await startOfflineRecording();

    latestRecorder!.stop = vi.fn(() => {
      latestRecorder!.state = 'inactive';
      latestRecorder!.ondataavailable?.({ data: new Blob(['frame'], { type: 'video/webm' }) });
      latestRecorder!.onstop?.();
    });

    const blob = await stopOfflineRecording();
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.size).toBeGreaterThan(0);
    expect(trackStop).toHaveBeenCalledTimes(1);
  });

  it('settles stopOfflineRecording when error fires after stop is requested (error -> dataavailable -> stop)', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onAsyncError = vi.fn();
    const { startOfflineRecording, stopOfflineRecording } = useSetupRecorder();
    await startOfflineRecording(onAsyncError);

    latestRecorder!.stop = vi.fn(() => {
      queueMicrotask(() => {
        latestRecorder!.onerror?.({
          error: new Error('EncodingError: stop failed'),
        } as unknown as Event & { error?: unknown });
        latestRecorder!.ondataavailable?.({ data: new Blob(['partial'], { type: 'video/webm' }) });
        latestRecorder!.state = 'inactive';
        latestRecorder!.onstop?.();
      });
    });

    const stopPromise = stopOfflineRecording();
    const result = await Promise.race([
      stopPromise.then((blob) => ({ status: 'settled' as const, blob })),
      new Promise<{ status: 'timeout' }>((resolve) =>
        setTimeout(() => resolve({ status: 'timeout' }), 100)
      ),
    ]);

    expect(result.status).toBe('settled');
    if (result.status === 'settled') {
      expect(result.blob).toBeNull();
    }
    expect(onAsyncError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'EncodingError: stop failed' })
    );
    expect(trackStop).toHaveBeenCalledTimes(1);
    consoleErrorSpy.mockRestore();
  });

  it('settles stopOfflineRecording with null and cleans up when recorder.stop() throws', async () => {
    const { startOfflineRecording, stopOfflineRecording } = useSetupRecorder();
    await startOfflineRecording();

    latestRecorder!.stop = vi.fn(() => {
      throw new Error('InvalidStateError: cannot stop');
    });

    const blob = await stopOfflineRecording();
    expect(blob).toBeNull();
    expect(trackStop).toHaveBeenCalledTimes(1);
  });

  describe('video origin estimate', () => {
    let now = 0;
    let frames: Map<number, FrameRequestCallback>;
    let nextId = 0;

    beforeEach(() => {
      now = 1000;
      frames = new Map();
      nextId = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now);
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
        frames.set(++nextId, callback);
        return nextId;
      }));
      vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => frames.delete(id)));
    });

    const runFrame = (time: number) => {
      now = time;
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(time));
    };

    function useStubbedRecorder(readyState = 2) {
      const hook = useSetupRecorder();
      const drawImage = vi.fn();
      const canvas = hook.recordingCanvasRef.current!;
      canvas.getContext = vi.fn(() => ({ drawImage })) as unknown as HTMLCanvasElement['getContext'];
      const video = { videoWidth: 640, videoHeight: 480, readyState };
      const videoRef = { current: video as unknown as HTMLVideoElement };
      const recorderHook = useSessionRecorder({ videoRef });
      (recorderHook.recordingCanvasRef as { current: HTMLCanvasElement | null }).current = canvas;
      return { ...recorderHook, drawImage, video };
    }

    it('draws only after recorder.start()', async () => {
      const { startOfflineRecording, drawImage } = useStubbedRecorder();
      await startOfflineRecording();
      expect(drawImage).toHaveBeenCalledOnce();
      expect(latestRecorder!.start.mock.invocationCallOrder[0]).toBeLessThan(
        drawImage.mock.invocationCallOrder[0]
      );
    });

    it('takes the first rAF time, not the draw time, and keeps it', async () => {
      const { startOfflineRecording, videoOriginRef } = useStubbedRecorder();
      await startOfflineRecording();
      expect(videoOriginRef.current).toBeNull();
      runFrame(1120); // the main thread stalled 120ms after the draw
      expect(videoOriginRef.current).toBe(1120);
      runFrame(1200);
      expect(videoOriginRef.current).toBe(1120);
    });

    it('resets on restart, even when the restart fails early', async () => {
      const { startOfflineRecording, videoOriginRef, recordingCanvasRef } = useStubbedRecorder();
      await startOfflineRecording();
      runFrame(1010);
      await startOfflineRecording();
      expect(videoOriginRef.current).toBeNull();
      runFrame(2000);
      expect(videoOriginRef.current).toBe(2000);
      (recordingCanvasRef as { current: HTMLCanvasElement | null }).current = null;
      await expect(startOfflineRecording()).rejects.toThrow('not ready');
      expect(videoOriginRef.current).toBeNull();
    });

    it('stays null when the video was not ready for the first draw', async () => {
      const { startOfflineRecording, videoOriginRef, video, drawImage } = useStubbedRecorder(0);
      await startOfflineRecording();
      video.readyState = 2;
      runFrame(1100);
      runFrame(1200);
      expect(drawImage).toHaveBeenCalled();
      expect(videoOriginRef.current).toBeNull();
    });

    it('does not draw when start() throws', async () => {
      const { startOfflineRecording, drawImage } = useStubbedRecorder();
      const Base = MediaRecorder as unknown as new (s: MediaStream) => MockMediaRecorderInstance;
      vi.stubGlobal('MediaRecorder', class extends Base {
        constructor(stream: MediaStream) {
          super(stream);
          this.start = vi.fn(() => { throw new Error('NotSupportedError'); });
        }
      });
      await expect(startOfflineRecording()).rejects.toThrow('NotSupportedError');
      expect(drawImage).not.toHaveBeenCalled();
      expect(frames.size).toBe(0);
    });

    it('cancels the draw loop when the start fails asynchronously', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { startOfflineRecording } = useStubbedRecorder();
      const Base = MediaRecorder as unknown as new (s: MediaStream) => MockMediaRecorderInstance;
      vi.stubGlobal('MediaRecorder', class extends Base {
        constructor(stream: MediaStream) {
          super(stream);
          this.start = vi.fn(() => {
            queueMicrotask(() => this.onerror?.({ error: new Error('boom') } as unknown as Event));
          });
        }
      });
      await expect(startOfflineRecording()).rejects.toThrow('boom');
      expect(frames.size).toBe(0);
    });
  });
});
