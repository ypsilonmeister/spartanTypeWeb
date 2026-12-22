import { describe, expect, it, vi } from 'vitest';
import {
  createHandWorkerStore,
  WORKER_INIT_FAILED,
  WORKER_LOAD_FAILED,
} from '../handWorkerStore';

class FakeWorker {
  listeners: Record<string, ((event: unknown) => void)[]> = {};
  postMessage = vi.fn();
  terminate = vi.fn();
  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  emit(type: 'message' | 'error', event: object) {
    this.listeners[type]?.forEach((listener) => listener(event));
  }
  ready(delegate: 'GPU' | 'CPU' = 'GPU') {
    this.emit('message', { data: { type: 'INIT_SUCCESS', delegate } });
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const store = createHandWorkerStore(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { store, workers };
}

describe('createHandWorkerStore', () => {
  it('creates one worker however often it is asked to start', () => {
    const { store, workers } = setup();
    store.ensureStarted();
    store.ensureStarted();
    workers[0].ready();
    store.ensureStarted();

    expect(workers).toHaveLength(1);
    expect(workers[0].postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'INIT' });
  });

  it('keeps the ready state and snapshot identity for a late subscriber', () => {
    const { store, workers } = setup();
    store.ensureStarted();
    workers[0].ready('CPU');

    store.subscribe(vi.fn());
    expect(store.getSnapshot()).toMatchObject({ status: 'ready', delegate: 'CPU', error: null });
    expect(store.getSnapshot()).toBe(store.getSnapshot());
  });

  it('fails when the constructor throws, and retries', () => {
    const create = vi.fn(() => {
      throw new Error('blocked by CSP');
    });
    const store = createHandWorkerStore(create);
    store.ensureStarted();
    expect(store.getSnapshot()).toMatchObject({
      worker: null,
      status: 'failed',
      error: 'blocked by CSP',
    });

    store.retry();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['', WORKER_LOAD_FAILED],
    ['   ', WORKER_LOAD_FAILED],
    ['SyntaxError', 'SyntaxError'],
  ])('reports an error event with message %j', (message, expected) => {
    const { store, workers } = setup();
    store.ensureStarted();
    workers[0].emit('error', { message });

    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toEqual({
      worker: null,
      status: 'failed',
      delegate: null,
      error: expected,
    });
  });

  it('treats INIT_ERROR as a failure and never leaves the message empty', () => {
    const { store, workers } = setup();
    store.ensureStarted();
    workers[0].emit('message', { data: { type: 'INIT_ERROR', error: '' } });

    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(store.getSnapshot().error).toBe(WORKER_INIT_FAILED);
  });

  it('clears the error after a successful retry and ignores the replaced worker', () => {
    const { store, workers } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    store.ensureStarted();
    workers[0].emit('message', { data: { type: 'INIT_ERROR', error: 'offline' } });

    store.retry();
    workers[0].ready();
    workers[0].emit('error', { message: 'late' });
    expect(store.getSnapshot()).toMatchObject({ status: 'loading', error: null });

    workers[1].ready('CPU');
    expect(store.getSnapshot()).toMatchObject({
      worker: workers[1],
      status: 'ready',
      delegate: 'CPU',
      error: null,
    });
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it('stays ready after a later error and does not let retry replace the worker', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, workers } = setup();
    store.ensureStarted();
    workers[0].ready();
    workers[0].emit('error', { message: 'during analysis' });
    store.retry();

    expect(store.getSnapshot().status).toBe('ready');
    expect(workers[0].terminate).not.toHaveBeenCalled();
    expect(workers).toHaveLength(1);
  });
});
