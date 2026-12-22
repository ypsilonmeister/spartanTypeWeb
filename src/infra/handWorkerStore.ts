import type { HandLandmarkerDelegate } from './createHandLandmarker';
import type { WorkerRequest, WorkerResponse } from './workerProtocol';

export interface HandWorkerSnapshot {
  worker: Worker | null;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  delegate: HandLandmarkerDelegate | null;
  /** Always non-empty when status is 'failed'. */
  error: string | null;
}

export const WORKER_LOAD_FAILED = 'Worker script failed to load.';
export const WORKER_INIT_FAILED = 'Hand tracking failed to initialize.';

const IDLE: HandWorkerSnapshot = { worker: null, status: 'idle', delegate: null, error: null };

/**
 * State of the hand-tracking worker shared by every screen, so that a component
 * mounted later sees the same readiness, delegate and failure. Snapshots are
 * immutable and keep their identity until something changes.
 */
export function createHandWorkerStore(createWorker: () => Worker) {
  let snapshot = IDLE;
  const listeners = new Set<() => void>();

  const set = (next: HandWorkerSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };

  const fail = (reason: unknown, fallback: string) => {
    snapshot.worker?.terminate();
    const text = reason instanceof Error ? reason.message : String(reason ?? '');
    set({ worker: null, status: 'failed', delegate: null, error: text.trim() || fallback });
  };

  const start = () => {
    let worker: Worker;
    try {
      worker = createWorker();
    } catch (err) {
      fail(err, WORKER_INIT_FAILED);
      return;
    }
    set({ worker, status: 'loading', delegate: null, error: null });

    worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
      if (snapshot.worker !== worker) return;
      if (e.data.type === 'INIT_SUCCESS') {
        set({ worker, status: 'ready', delegate: e.data.delegate, error: null });
      } else if (e.data.type === 'INIT_ERROR') {
        fail(e.data.error, WORKER_INIT_FAILED);
      }
    });
    worker.addEventListener('error', (e: ErrorEvent) => {
      if (snapshot.worker !== worker) return;
      // A worker that already initialized may be in the middle of an analysis.
      if (snapshot.status === 'ready') {
        console.error('Hand tracking worker error:', e.message);
        return;
      }
      fail(e.message, WORKER_LOAD_FAILED);
    });

    try {
      worker.postMessage({ type: 'INIT' } satisfies WorkerRequest);
    } catch (err) {
      fail(err, WORKER_INIT_FAILED);
    }
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => IDLE,
    ensureStarted() {
      if (snapshot.status === 'idle' || snapshot.status === 'failed') start();
    },
    /** Only after a failure, so a worker in use is never terminated. */
    retry() {
      if (snapshot.status === 'failed') start();
    },
  };
}

export const handWorkerStore = createHandWorkerStore(
  // NOTE: must be a CLASSIC worker (no `{ type: 'module' }`).
  // MediaPipe's WASM loader uses importScripts() internally, which is forbidden
  // in module workers and throws "ModuleFactory not set". Vite inlines the
  // worker's static imports into a single classic worker bundle.
  () => new Worker(new URL('../workers/handTracker.worker.ts', import.meta.url))
);
