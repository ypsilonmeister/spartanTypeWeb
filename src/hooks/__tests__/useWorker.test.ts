import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class FakeWorker {
  static instances: FakeWorker[] = [];
  listeners: Record<string, ((event: unknown) => void)[]> = {};
  posted: unknown[] = [];
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  emit(type: string, event: object) {
    this.listeners[type]?.forEach((listener) => listener(event));
  }
  succeed(delegate = 'GPU') {
    this.emit('message', { data: { type: 'INIT_SUCCESS', delegate } });
  }
  fail(error = 'boom') {
    this.emit('message', { data: { type: 'INIT_ERROR', error } });
  }
}

let store: typeof import('../useWorker');
const last = () => FakeWorker.instances.at(-1)!;
const state = () => store.getWorkerSnapshot();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  FakeWorker.instances = [];
  vi.resetModules();
  store = await import('../useWorker');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('worker store', () => {
  it('creates one worker and sends INIT once', () => {
    store.ensureWorkerStarted();
    store.ensureWorkerStarted();
    expect(FakeWorker.instances).toHaveLength(1);
    expect(last().posted).toEqual([{ type: 'INIT' }]);
  });

  it('turns slow at 30s without killing the worker, and recovers on a late success', () => {
    store.ensureWorkerStarted();
    vi.advanceTimersByTime(29_999);
    expect(state().isSlow).toBe(false);
    vi.advanceTimersByTime(1);
    expect(state().isSlow).toBe(true);
    expect(last().terminate).not.toHaveBeenCalled();
    last().succeed();
    expect(state()).toMatchObject({ isReady: true, isSlow: false, error: null });
  });

  it.each([
    ['success', (w: FakeWorker) => w.succeed()],
    ['INIT error', (w: FakeWorker) => w.fail()],
    ['worker error', (w: FakeWorker) => w.emit('error', { message: 'x' })],
  ])('clears the timer on %s', (_, act) => {
    store.ensureWorkerStarted();
    act(last());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replaces an empty error message', () => {
    store.ensureWorkerStarted();
    last().emit('error', { message: '' });
    expect(state().error).toBeTruthy();
  });

  it('ignores worker errors after readiness', () => {
    store.ensureWorkerStarted();
    last().succeed();
    last().emit('error', { message: 'x' });
    expect(state()).toMatchObject({ isReady: true, error: null });
  });

  it('restarts synchronously and ignores the old worker and its timer', () => {
    store.ensureWorkerStarted();
    const old = last();
    vi.advanceTimersByTime(20_000);
    const listener = vi.fn(() => expect(state()).toMatchObject({ isReady: false, error: null, isSlow: false }));
    store.subscribeWorker(listener);
    store.restartWorker();
    expect(listener).toHaveBeenCalledOnce();
    expect(old.terminate).toHaveBeenCalledOnce();
    expect(state().worker).toBe(last());
    expect(last().posted).toEqual([{ type: 'INIT' }]);
    old.succeed();
    old.fail();
    vi.advanceTimersByTime(10_000);
    expect(state()).toMatchObject({ isReady: false, error: null, isSlow: false });
  });

  it('restarts once on remount with a stored error, even when the effect runs twice', () => {
    store.ensureWorkerStarted();
    last().fail();
    expect(FakeWorker.instances).toHaveLength(1);
    store.ensureWorkerStarted();
    store.ensureWorkerStarted();
    expect(FakeWorker.instances).toHaveLength(2);
    expect(state().error).toBeNull();
  });

  it('publishes the delegate', () => {
    store.ensureWorkerStarted();
    last().succeed('CPU');
    expect(state().delegate).toBe('CPU');
  });

  it.each([
    ['INIT error', (w: FakeWorker) => w.fail()],
    ['load error', (w: FakeWorker) => w.emit('error', { message: '  ' })],
  ])('terminates and releases the worker on %s', (_, act) => {
    store.ensureWorkerStarted();
    act(last());
    expect(last().terminate).toHaveBeenCalledOnce();
    expect(state()).toMatchObject({ worker: null, isReady: false, delegate: null });
    expect(state().error?.trim()).toBeTruthy();
  });

  it('records a throwing constructor and tries again on the next start', () => {
    const create = vi.fn(function () {
      throw new Error('blocked by CSP');
    });
    vi.stubGlobal('Worker', create);
    store.ensureWorkerStarted();
    expect(state()).toMatchObject({ worker: null, error: 'blocked by CSP' });
    store.ensureWorkerStarted();
    expect(create).toHaveBeenCalledTimes(2);
  });
});
