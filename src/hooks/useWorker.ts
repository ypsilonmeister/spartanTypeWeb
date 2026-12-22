import { useEffect, useSyncExternalStore } from 'react';
import type { WorkerRequest, WorkerResponse } from '../infra/workerProtocol';

export const MODEL_LOAD_TIMEOUT_MS = 30_000;
const LOAD_FAILED = 'The hand tracking worker failed to load.';

export interface WorkerSnapshot {
  worker: Worker | null;
  isReady: boolean;
  error: string | null;
  /** The model is not ready yet after MODEL_LOAD_TIMEOUT_MS. It may still finish. */
  isSlow: boolean;
}

const NO_WORKER: WorkerSnapshot = { worker: null, isReady: false, error: null, isSlow: false };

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

/** Terminates the current worker, if any, and initialises a new one. */
export function restartWorker(): void {
  clearSlowTimer();
  snapshot.worker?.terminate();

  // NOTE: must be a CLASSIC worker (no `{ type: 'module' }`).
  // MediaPipe's WASM loader uses importScripts() internally, which is forbidden
  // in module workers and throws "ModuleFactory not set". Vite inlines the
  // static imports below into a single classic worker bundle.
  const worker = new Worker(new URL('../workers/handTracker.worker.ts', import.meta.url));
  const isCurrent = () => snapshot.worker === worker;

  const failed = (error: string) => {
    clearSlowTimer();
    update({ error: error || LOAD_FAILED, isSlow: false });
  };

  worker.addEventListener('message', (e: MessageEvent<WorkerResponse>) => {
    if (!isCurrent()) return;
    if (e.data.type === 'INIT_SUCCESS') {
      clearSlowTimer();
      update({ isReady: true, error: null, isSlow: false });
    } else if (e.data.type === 'INIT_ERROR') {
      failed(e.data.error);
    }
  });
  worker.addEventListener('error', (e: ErrorEvent) => {
    if (!isCurrent()) return;
    if (snapshot.isReady) {
      console.error('Hand tracking worker error:', e.message);
      return;
    }
    failed(e.message);
  });

  snapshot = { worker, isReady: false, error: null, isSlow: false };
  worker.postMessage({ type: 'INIT' } satisfies WorkerRequest);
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
  const { worker, isReady, error, isSlow } = useSyncExternalStore(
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
    restartWorker,
  };
}
