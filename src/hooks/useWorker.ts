import { useEffect, useSyncExternalStore } from 'react';
import type { HandLandmarkerDelegate } from '../infra/createHandLandmarker';
import type { WorkerRequest, WorkerResponse } from '../infra/workerProtocol';

export const MODEL_LOAD_TIMEOUT_MS = 30_000;
const LOAD_FAILED = 'The hand tracking worker failed to load.';

export interface WorkerSnapshot {
  worker: Worker | null;
  isReady: boolean;
  error: string | null;
  /** The model is not ready yet after MODEL_LOAD_TIMEOUT_MS. It may still finish. */
  isSlow: boolean;
  delegate: HandLandmarkerDelegate | null;
}

const NO_WORKER: WorkerSnapshot = {
  worker: null,
  isReady: false,
  error: null,
  isSlow: false,
  delegate: null,
};

let snapshot = NO_WORKER;
let slowTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());

function clearSlowTimer(): void {
  if (slowTimer !== null) clearTimeout(slowTimer);
  slowTimer = null;
}

function update(patch: Partial<WorkerSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  notify();
}

/** Releases the worker; `error` is what every screen shows until a restart. */
function fail(reason: unknown): void {
  clearSlowTimer();
  snapshot.worker?.terminate();
  const text = reason instanceof Error ? reason.message : String(reason ?? '');
  snapshot = { ...NO_WORKER, error: text.trim() || LOAD_FAILED };
  notify();
}

/** Terminates the current worker, if any, and initialises a new one. */
export function restartWorker(): void {
  clearSlowTimer();
  snapshot.worker?.terminate();

  let worker: Worker;
  try {
    // NOTE: must be a CLASSIC worker (no `{ type: 'module' }`).
    // MediaPipe's WASM loader uses importScripts() internally, which is forbidden
    // in module workers and throws "ModuleFactory not set". Vite inlines the
    // static imports below into a single classic worker bundle.
    worker = new Worker(new URL('../workers/handTracker.worker.ts', import.meta.url));
  } catch (err) {
    snapshot = NO_WORKER;
    fail(err);
    return;
  }
  const isCurrent = () => snapshot.worker === worker;

  worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
    if (!isCurrent()) return;
    if (e.data.type === 'INIT_SUCCESS') {
      clearSlowTimer();
      update({ isReady: true, error: null, isSlow: false, delegate: e.data.delegate });
    } else if (e.data.type === 'INIT_ERROR') {
      fail(e.data.error);
    }
  });
  worker.addEventListener('error', (e: ErrorEvent) => {
    if (!isCurrent()) return;
    // An initialized worker may be in the middle of an analysis.
    if (snapshot.isReady) {
      console.error('Hand tracking worker error:', e.message);
      return;
    }
    fail(e.message);
  });

  snapshot = { ...NO_WORKER, worker };
  try {
    worker.postMessage({ type: 'INIT' } satisfies WorkerRequest);
  } catch (err) {
    fail(err);
    return;
  }
  slowTimer = setTimeout(() => {
    if (isCurrent()) update({ isSlow: true });
  }, MODEL_LOAD_TIMEOUT_MS);
  notify();
}

/** Starts the shared worker, or replaces one whose initialisation failed. */
export function ensureWorkerStarted(): void {
  if (!snapshot.worker || snapshot.error !== null) restartWorker();
}

export function subscribeWorker(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getWorkerSnapshot = (): WorkerSnapshot => snapshot;
const getServerSnapshot = (): WorkerSnapshot => NO_WORKER;

export function useWorker() {
  const { worker, isReady, error, isSlow, delegate } = useSyncExternalStore(
    subscribeWorker,
    getWorkerSnapshot,
    getServerSnapshot
  );

  // Reads the live store, so the second StrictMode effect sees the first one's restart.
  useEffect(() => {
    ensureWorkerStarted();
  }, []);

  return {
    worker,
    isWorkerReady: isReady,
    workerError: error,
    isWorkerSlow: isSlow,
    delegate,
    restartWorker,
  };
}
