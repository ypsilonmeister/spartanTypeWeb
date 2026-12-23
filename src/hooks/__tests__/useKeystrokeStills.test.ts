import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeystrokeStills } from '../useKeystrokeStills';
import { createKeystrokeStillRecorder } from '../../infra/keystrokeStillRecorder';

const react = vi.hoisted(() => ({ current: null as unknown as Record<string, unknown> }));
vi.mock('react', async () => {
  const { createReactStandIn } = await import('./reactStandIn');
  react.current = createReactStandIn();
  return react.current;
});
vi.mock('../../infra/keystrokeStillRecorder', () => ({ createKeystrokeStillRecorder: vi.fn() }));

const standIn = () => react.current as unknown as {
  renderOnce<T>(hook: () => T): T;
  unmount(): void;
};
const recorder = { request: vi.fn(), stop: vi.fn(async () => null), dispose: vi.fn() };
const videoRef = { current: {} as HTMLVideoElement };
const size = { width: 4, height: 2 };
const render = () => standIn().renderOnce(() => useKeystrokeStills(videoRef));

beforeEach(() => {
  standIn().unmount();
  vi.clearAllMocks();
  vi.mocked(createKeystrokeStillRecorder).mockReturnValue(recorder);
});

describe('useKeystrokeStills', () => {
  it('forwards recorded keystrokes only, then stops once', async () => {
    const stills = render();
    stills.captureStill(0);
    stills.startStills(size, 10);
    expect(createKeystrokeStillRecorder).toHaveBeenCalledWith({ video: videoRef.current, size, sessionStartMs: 10 });
    stills.captureStill(-1);
    stills.captureStill(0);
    expect(recorder.request.mock.calls).toEqual([[0]]);
    await expect(stills.stopStills()).resolves.toBeUndefined();
    await stills.stopStills();
    expect(recorder.stop).toHaveBeenCalledOnce();
  });

  it('disposes on unmount', () => {
    render().startStills(size, 0);
    standIn().unmount();
    expect(recorder.dispose).toHaveBeenCalledOnce();
  });
});
