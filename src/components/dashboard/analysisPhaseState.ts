import type { OfflineAnalysisProgress, OfflineAnalysisStatus } from '../../infra/offlineAnalyzer';

export interface AnalysisRunState {
  run: 'running' | 'cancelled' | 'failed';
  /** Integer percent. */
  progress: number;
  status: OfflineAnalysisStatus;
  /** Rounded up to 5 s; null while estimating. */
  etaSeconds: number | null;
  failure: string | null;
}

export type AnalysisRunAction =
  | { type: 'progress'; update: OfflineAnalysisProgress }
  | { type: 'cancelled' }
  | { type: 'failed'; message: string }
  | { type: 'restarted' };

export type AnalysisScreen = 'loading' | 'slow' | 'analyzing' | 'cancelled' | 'failed';

export const INITIAL_RUN_STATE: AnalysisRunState = {
  run: 'running',
  progress: 0,
  status: 'preparing',
  etaSeconds: null,
  failure: null,
};

const ETA_STEP_S = 5;

function roundEta(remainingMs: number | null): number | null {
  if (remainingMs === null) return null;
  return Math.max(1, Math.ceil(remainingMs / (ETA_STEP_S * 1000))) * ETA_STEP_S;
}

/** Returns the same object when nothing visible changes, so React skips the render. */
export function analysisRunReducer(state: AnalysisRunState, action: AnalysisRunAction): AnalysisRunState {
  switch (action.type) {
    case 'progress': {
      const { progress, status = state.status, remainingMs } = action.update;
      const next = {
        ...state,
        status,
        progress: progress === undefined ? state.progress : Math.floor(progress),
        etaSeconds: remainingMs === undefined ? state.etaSeconds : roundEta(remainingMs),
      };
      return next.status === state.status
        && next.progress === state.progress
        && next.etaSeconds === state.etaSeconds
        ? state
        : next;
    }
    case 'cancelled':
      return { ...state, run: 'cancelled' };
    case 'failed':
      return { ...state, run: 'failed', failure: action.message };
    case 'restarted':
      return INITIAL_RUN_STATE;
  }
}

export function resolveAnalysisScreen(
  run: AnalysisRunState['run'],
  worker: { isReady: boolean; isSlow: boolean; error: string | null }
): AnalysisScreen {
  if (run === 'cancelled') return 'cancelled';
  if (run === 'failed' || worker.error !== null) return 'failed';
  if (!worker.isReady) return worker.isSlow ? 'slow' : 'loading';
  return 'analyzing';
}
