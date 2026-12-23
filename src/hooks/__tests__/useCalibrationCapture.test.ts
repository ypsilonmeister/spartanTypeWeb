import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** jsdom 無しで hook を動かすための最小限の React 代替。 */
const runtime = vi.hoisted(() => {
  const slots: unknown[] = [];
  let index = 0;
  let pending: (() => void)[] = [];
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const slot = <T,>(init: () => T): T => {
    const i = index++;
    if (!(i in slots)) slots[i] = init();
    return slots[i] as T;
  };
  const memo = <T,>(fn: () => T, deps: unknown[]): T => {
    const s = slot(() => ({ deps: undefined as unknown[] | undefined, value: undefined as T }));
    if (!same(s.deps, deps)) Object.assign(s, { deps, value: fn() });
    return s.value;
  };
  return {
    useMemo: memo,
    useCallback: <T,>(fn: T, deps: unknown[]) => memo(() => fn, deps),
    useRef: <T,>(value: T) => slot(() => ({ current: value })),
    useState: <T,>(init: T) => {
      const s = slot(() => {
        const state = {
          value: init,
          set: (next: T | ((prev: T) => T)) => {
            state.value = typeof next === 'function' ? (next as (p: T) => T)(state.value) : next;
          },
        };
        return state;
      });
      return [s.value, s.set] as const;
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const s = slot(() => ({ deps: undefined as unknown[] | undefined, cleanup: undefined as void | (() => void) }));
      if (!same(s.deps, deps)) {
        s.deps = deps;
        pending.push(() => {
          s.cleanup?.();
          s.cleanup = fn();
        });
      }
    },
    render<T>(hook: () => T): T {
      // state が落ち着くよう 2 回描画する。
      let result!: T;
      for (let pass = 0; pass < 2; pass++) {
        index = 0;
        pending = [];
        result = hook();
        pending.forEach((run) => run());
      }
      return result;
    },
    reset() {
      slots.length = 0;
    },
  };
});

const detector = vi.hoisted(() => ({ landmarks: [] as unknown[], error: null as Error | null }));

vi.mock('react', () => runtime);
vi.mock('../../utils/handTracker', () => ({
  HandTracker: {
    getInstance: () => ({
      initialize: async () => {},
      getDelegate: () => 'GPU',
      detectForVideo: () => {
        if (detector.error) throw detector.error;
        return { landmarks: detector.landmarks };
      },
    }),
  },
}));
vi.mock('@mediapipe/tasks-vision', () => ({
  DrawingUtils: class {
    drawConnectors() {}
    drawLandmarks() {}
  },
  HandLandmarker: { HAND_CONNECTIONS: [] },
}));

import { useCalibrationCapture } from '../useCalibrationCapture';
import { useCalibrationHandRenderer } from '../useCalibrationHandRenderer';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import { parseKLE } from '../../utils/kleParser';

const layout = parseKLE(LAYOUT_PRESETS['us-standard'].data, false);
const center = (label: string) => {
  const k = layout.keys.find((key) => key.label === label)!;
  return { x: k.x + k.w / 2, y: k.y + k.h / 2 };
};

const WIDTH = 1000;
const HEIGHT = 500;
const TIPS = { Thumb: 4, Index: 8, Middle: 12, Ring: 16, Pinky: 20 };

/** 指定キーの真上 (40px/U) に指先を置いた手。 */
function hand(wristX: number, keys: Partial<Record<keyof typeof TIPS, string>>) {
  const landmarks = Array.from({ length: 21 }, () => ({ x: wristX, y: 0.9 }));
  for (const [finger, label] of Object.entries(keys)) {
    const c = center(label);
    landmarks[TIPS[finger as keyof typeof TIPS]] = { x: (c.x * 40) / WIDTH, y: (c.y * 40) / HEIGHT };
  }
  return { landmarks };
}

const HOME = () => [
  hand(0.1, { Pinky: 'A', Ring: 'S', Middle: 'D', Index: 'F' }),
  hand(0.6, { Index: 'J', Middle: 'K', Ring: 'L', Pinky: ';' }),
];
const corner = (label: string) =>
  label === 'Q' || label === 'Z'
    ? [hand(0.1, { Pinky: label }), hand(0.6, {})]
    : [hand(0.1, {}), hand(0.6, { Pinky: label })];

describe('useCalibrationCapture', () => {
  const canvas = { width: WIDTH, height: HEIGHT };
  const showToast = vi.fn();
  let mirrored = false;
  const render = () =>
    runtime.render(() =>
      useCalibrationCapture({
        activeLayout: layout,
        canvasRef: { current: canvas as HTMLCanvasElement },
        isMirrored: mirrored,
        showToast,
        t: (key) => key,
      })
    );

  beforeEach(() => {
    vi.useFakeTimers();
    runtime.reset();
    showToast.mockReset();
    mirrored = false;
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
  });
  afterEach(() => vi.useRealTimers());

  /** カウントダウンを終えてからフレームを流し、判定まで進める。 */
  const run = (frame: (i: number) => ReturnType<typeof HOME>, count = 12) => {
    vi.advanceTimersByTime(3000);
    let api = render();
    for (let i = 0; i < count; i++) api.onHandsFrame(frame(i));
    vi.advanceTimersByTime(2000);
    api = render();
    return api;
  };

  const calibrate = () => {
    render().beginCalibration();
    render().handleCaptureHome();
    let api = run(HOME);
    for (const label of ['Q', 'Z', 'P', '/']) {
      api.handleCaptureCorner();
      api = run(() => corner(label));
    }
    return api;
  };

  it('counts down, ignores further triggers and completes a passing calibration', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    expect(render().captureStatus).toEqual({ stage: 'countdown', secondsLeft: 3 });
    vi.advanceTimersByTime(1000);
    render().handleCaptureHome();
    expect(render().captureStatus).toEqual({ stage: 'countdown', secondsLeft: 2 });
    runtime.reset();

    const api = calibrate();
    expect(api.phase).toBe('complete');
    expect(api.captured).toHaveLength(12);
    expect(api.captured[0].sampleCount).toBe(12);
    expect(api.assessment!.quality.passed).toBe(true);
  });

  it('cancels on reset', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    render().handleReset();
    const api = run(HOME);
    expect(api.phase).toBe('select');
    expect(api.captured).toHaveLength(0);
    expect(api.captureStatus.stage).toBe('idle');
  });

  it('cancels on mirror or canvas size change', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    mirrored = true;
    render();
    expect(run(HOME).captured).toHaveLength(0);

    mirrored = false;
    render().handleCaptureHome();
    canvas.width = 640;
    const api = run(HOME);
    expect(api.captured).toHaveLength(0);
    expect(api.captureStatus.stage).toBe('idle');
  });

  it('stays on the step when the fingers are unstable', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    const api = run((i) => HOME().map((h) => ({
      landmarks: h.landmarks.map((p) => ({ x: p.x + (i % 2) * 0.03, y: p.y })),
    })));
    expect(api.phase).toBe('home');
    expect(showToast).toHaveBeenCalledWith('calibration.unstableToast', 'warning');
  });

  it('rejects when too few frames arrive', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    expect(run(HOME, 5).phase).toBe('home');
    expect(showToast).toHaveBeenCalledWith('calibration.tooFewFramesToast', 'warning');
  });

  const setPointerCapture = vi.fn();
  /** canvas と同じ大きさ (CSS px = canvas px) で表示されているとみなす。 */
  const mockCanvasElement = () =>
    Object.assign(canvas, {
      setPointerCapture,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: canvas.width, height: HEIGHT }),
    });
  const pointer = (
    x: number,
    y: number,
    init: { pointerId?: number; pointerType?: string; button?: number } = {}
  ) =>
    ({
      clientX: x,
      clientY: y,
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      ...init,
    }) as unknown as React.PointerEvent<HTMLCanvasElement>;

  const drag = (api: ReturnType<typeof render>, index: number, dx: number) => {
    const p = api.captured[index].camera;
    mockCanvasElement();
    api.handleCanvasPointerDown(pointer(p.x, p.y));
    render().handleCanvasPointerMove(pointer(p.x + dx, p.y));
    render().handleCanvasPointerEnd(pointer(p.x + dx, p.y));
    return render();
  };

  /** 完了画面で先頭の点をタッチでつかむ。 */
  const grab = () => {
    setPointerCapture.mockClear();
    const api = calibrate();
    mockCanvasElement();
    const before = api.captured[0];
    const { x, y } = before.camera;
    api.handleCanvasPointerDown(pointer(x + 10, y - 5, { pointerType: 'touch' }));
    return { before, x, y };
  };
  const moveTo = (x: number, y: number, pointerId = 1) => {
    render().handleCanvasPointerMove(pointer(x, y, { pointerId }));
    return render().captured[0];
  };

  it('captures a touch pointer and moves the point by the pointer delta', () => {
    const { x, y } = grab();
    expect(setPointerCapture).toHaveBeenCalledWith(1);
    expect(render().draggedPointIndex).toBe(0);
    const point = moveTo(x + 40, y + 15);
    expect(point.camera.x).toBeCloseTo(x + 30);
    expect(point.camera.y).toBeCloseTo(y + 20);
    expect(point.adjusted).toBe(true);
  });

  it('changes nothing on a press without movement', () => {
    const { before, x, y } = grab();
    const captured = render().captured;
    render().handleCanvasPointerMove(pointer(x + 10, y - 5));
    render().handleCanvasPointerEnd(pointer(x + 10, y - 5));
    expect(render().captured).toBe(captured);
    expect(render().captured[0]).toBe(before);
  });

  it('ignores a second pointer while dragging', () => {
    const { before, x, y } = grab();
    const other = render().captured[1].camera;
    render().handleCanvasPointerDown(pointer(other.x, other.y, { pointerId: 2 }));
    expect(render().draggedPointIndex).toBe(0);
    expect(moveTo(x + 50, y, 2)).toBe(before);
    render().handleCanvasPointerEnd(pointer(x, y, { pointerId: 2 }));
    expect(render().draggedPointIndex).toBe(0);
    expect(moveTo(x + 30, y).camera.x).toBeCloseTo(x + 20);
    expect(setPointerCapture).toHaveBeenCalledTimes(1);
  });

  it('ends the drag on cancel or lost capture and ignores later moves', () => {
    const { before, x, y } = grab();
    render().handleCanvasPointerEnd(pointer(x, y));
    render().handleCanvasPointerEnd(pointer(x, y));
    expect(render().draggedPointIndex).toBeNull();
    expect(moveTo(x + 50, y)).toBe(before);
  });

  it('keeps dragging outside the canvas and clamps to its edges', () => {
    const { x, y } = grab();
    expect(moveTo(-500, -500).camera).toEqual({ x: 0, y: 0 });
    expect(moveTo(5000, 5000).camera).toEqual({ x: WIDTH, y: HEIGHT });
    expect(moveTo(x + 10, y - 5).camera.x).toBeCloseTo(x);
  });

  it('does not start a drag for a non-primary button or outside the complete phase', () => {
    let api = calibrate();
    mockCanvasElement();
    setPointerCapture.mockClear();
    const { x, y } = api.captured[0].camera;
    api.handleCanvasPointerDown(pointer(x, y, { button: 2 }));
    expect(render().draggedPointIndex).toBeNull();

    api.handleRecapture();
    api = render();
    expect(api.phase).not.toBe('complete');
    api.handleCanvasPointerDown(pointer(x, y));
    expect(render().draggedPointIndex).toBeNull();
    expect(setPointerCapture).not.toHaveBeenCalled();
  });

  it.each(['handleReset', 'handleRecapture'] as const)('%s clears an active drag', (action) => {
    const { x, y } = grab();
    render()[action]();
    expect(render().draggedPointIndex).toBeNull();
    const captured = render().captured;
    render().handleCanvasPointerMove(pointer(x + 50, y));
    expect(render().captured).toBe(captured);
  });

  it('recaptures one corner key by replacing its point', () => {
    let api = drag(calibrate(), 8, 60);
    expect(api.assessment!.quality.passed).toBe(false);
    expect(api.assessment!.quality.manuallyAdjusted).toBe(true);
    const worst = api.assessment!.worst.anchor;

    api.handleRecapture();
    api = render();
    expect(api.phase).toBe('corners');
    expect(api.currentCorner?.display).toBe(worst.display);
    api.handleCaptureCorner();
    api = run(() => corner(worst.display));
    expect(api.phase).toBe('complete');
    expect(api.captured).toHaveLength(12);
    expect(api.assessment!.quality.passed).toBe(true);
  });

  it('recaptures all eight home points when a home key is worst', () => {
    let api = drag(calibrate(), 1, 25);
    expect(api.assessment!.worst.anchor.display).toBe('S');
    api.handleRecapture();
    api = render();
    expect(api.phase).toBe('home');
    api.handleCaptureHome();
    api = run(HOME);
    expect(api.phase).toBe('complete');
    expect(api.captured).toHaveLength(12);
    expect(api.captured.some((c) => c.adjusted)).toBe(false);
    expect(api.assessment!.quality.passed).toBe(true);
  });

  const resize = () => {
    canvas.width = 640;
    canvas.height = 480;
  };

  it('returns to the home step when the size changes between steps', () => {
    render().beginCalibration();
    render().handleCaptureHome();
    let api = run(HOME);
    expect(api.captureSize).toEqual({ width: WIDTH, height: HEIGHT });
    resize();
    api.handleCaptureCorner();
    api = render();
    expect(api.phase).toBe('home');
    expect(api.captured).toHaveLength(0);
    expect(api.captureSize).toBeNull();
    expect(api.captureStatus.stage).toBe('idle');
    expect(showToast).toHaveBeenCalledWith('calibration.sizeChangedToast', 'warning');
  });

  it('keeps the capture size and ignores drags after a resize on completion', () => {
    calibrate();
    resize();
    const before = render().captured;
    const api = drag(render(), 0, 30);
    expect(api.captured).toEqual(before);
    expect(api.captureSize).toEqual({ width: WIDTH, height: HEIGHT });
  });

  it('runs the whole home and corner flow again when recapturing after a resize', () => {
    let api = drag(calibrate(), 8, 60);
    resize();
    api.handleRecapture();
    api = render();
    expect(api.phase).toBe('corners');
    api.handleCaptureCorner();
    api = render();
    expect(api.phase).toBe('home');
    expect(api.captured).toHaveLength(0);

    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    api.handleCaptureHome();
    api = run(HOME);
    expect(api.phase).toBe('corners');
    expect(api.captured).toHaveLength(8);
  });

  it.each(['beginCalibration', 'handleReset'] as const)('%s clears the old capture size', (action) => {
    calibrate();
    render()[action]();
    expect(render().captureSize).toBeNull();
  });
});

/** 再生時刻は毎アニメーションフレーム進むが、映像は fps の頻度でしか更新されない。 */
describe.each(['requestVideoFrameCallback', 'getVideoPlaybackQuality'] as const)(
  'calibration renderer sample delivery (%s)',
  (frameApi) => {
    const RAF_PER_SECOND = 60;

    beforeEach(() => {
      vi.useFakeTimers();
      runtime.reset();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const detectErrors: unknown[] = [];

    /** dropTicks はフレームが表示されずに破棄されるアニメーションフレーム番号。 */
    async function captureHomeAt(fps: number, dropTicks: number[] = []) {
      let animationFrame = () => {};
      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        animationFrame = cb;
        return 1;
      });
      vi.stubGlobal('cancelAnimationFrame', () => {});
      vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 });
      detector.landmarks = HOME().map((h) => h.landmarks);

      let presented = 0;
      let dropped = 0;
      let frameCallback: (() => void) | null = null;
      const video = {
        readyState: 2,
        currentTime: 0,
        width: WIDTH,
        height: HEIGHT,
        videoWidth: WIDTH,
        videoHeight: HEIGHT,
        ...(frameApi === 'requestVideoFrameCallback'
          ? {
              requestVideoFrameCallback: (cb: () => void) => {
                frameCallback = cb;
                return 1;
              },
              cancelVideoFrameCallback: () => {},
            }
          : {
              // totalVideoFrames は破棄されたフレームも含む。
              getVideoPlaybackQuality: () => ({
                totalVideoFrames: presented + dropped,
                droppedVideoFrames: dropped,
              }),
            }),
      };
      const context = new Proxy({}, { get: () => () => {}, set: () => true });
      const videoRef = { current: video as unknown as HTMLVideoElement };
      const canvasRef = {
        current: { width: WIDTH, height: HEIGHT, getContext: () => context } as unknown as HTMLCanvasElement,
      };
      const stable = { captured: [], setPreviewPointers: () => {}, setIsReady: () => {}, setModelError: () => {}, setDelegate: () => {}, setDetectError: (value: unknown) => detectErrors.push(value) };
      const showToast = vi.fn();
      const render = () =>
        runtime.render(() => {
          const api = useCalibrationCapture({
            activeLayout: layout,
            canvasRef,
            isMirrored: false,
            showToast,
            t: (key) => key,
          });
          useCalibrationHandRenderer({
            ...stable,
            videoRef,
            canvasRef,
            isMirrored: false,
            phase: api.phase,
            computedHomography: null,
            draggedPointIndex: null,
            onHandsFrame: api.onHandsFrame,
          });
          return api;
        });

      render().beginCalibration();
      render().handleCaptureHome();
      await vi.advanceTimersByTimeAsync(3000);
      render();

      // サンプリングの 2 秒より少し長く回す。
      for (let i = 1; i <= RAF_PER_SECOND * 2.2; i++) {
        video.currentTime += 1 / RAF_PER_SECOND;
        if (dropTicks.includes(i)) dropped++;
        if (i % (RAF_PER_SECOND / fps) === 0) {
          presented++;
          const cb = frameCallback as (() => void) | null;
          frameCallback = null;
          cb?.();
        }
        animationFrame();
        vi.advanceTimersByTime(1000 / RAF_PER_SECOND);
      }
      return { api: render(), showToast };
    }

    it('reports a detection exception instead of freezing silently', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      detector.error = new Error('Aborted()');
      try {
        await captureHomeAt(30);
      } finally {
        detector.error = null;
      }
      // The stand-in replays the last animation frame callback, so only the first report counts.
      expect(detectErrors[0]).toBe('Aborted()');
    });

    it('never reports an empty detection error', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      detectErrors.length = 0;
      detector.error = new Error('');
      try {
        await captureHomeAt(30);
      } finally {
        detector.error = null;
      }
      expect(detectErrors[0]).toBe('Unknown detection error');
    });

    it('leaves the step pending when only 8 frames are presented in 2 s', async () => {
      const { api, showToast } = await captureHomeAt(4);
      expect(api.phase).toBe('home');
      expect(api.captured).toHaveLength(0);
      expect(showToast).toHaveBeenCalledWith('calibration.tooFewFramesToast', 'warning');
    });

    it('does not count dropped frames toward the minimum', async () => {
      const { api, showToast } = await captureHomeAt(4, [22, 52]);
      expect(api.phase).toBe('home');
      expect(api.captured).toHaveLength(0);
      expect(showToast).toHaveBeenCalledWith('calibration.tooFewFramesToast', 'warning');
    });

    it('counts presented frames, not animation frames', async () => {
      const { api } = await captureHomeAt(15);
      expect(api.phase).toBe('corners');
      expect(api.captured[0].sampleCount).toBeGreaterThanOrEqual(14);
      expect(api.captured[0].sampleCount).toBeLessThanOrEqual(16);
    });
  }
);
