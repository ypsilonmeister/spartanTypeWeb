import { useEffect, useSyncExternalStore } from 'react';
import { handWorkerStore } from '../infra/handWorkerStore';

export function useWorker() {
  const { worker, status, delegate, error } = useSyncExternalStore(
    handWorkerStore.subscribe,
    handWorkerStore.getSnapshot,
    handWorkerStore.getServerSnapshot
  );

  // Never during render: a throwing Worker constructor must not break the screen.
  useEffect(() => {
    handWorkerStore.ensureStarted();
  }, []);

  return {
    worker,
    isWorkerReady: status === 'ready',
    workerError: error,
    delegate,
    retry: handWorkerStore.retry,
  };
}
