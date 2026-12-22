import React, { useEffect, useReducer, useRef, useState } from 'react';
import type { UnanalyzedSessionData, SessionData } from '../../types/session';
import { getWorkerSnapshot, useWorker } from '../../hooks/useWorker';
import { useLanguage } from '../../hooks/useLanguage';
import type { KeyboardLayout } from '../../types/kle';
import type { ReplayFixture } from '../../types/replay';
import { runOfflineAnalysis, type OfflineAnalysisRun } from '../../infra/offlineAnalyzer';
import { encodePendingSession, PENDING_SESSION_EXTENSION } from '../../utils/pendingSession';
import { analysisRunReducer, INITIAL_RUN_STATE, resolveAnalysisScreen } from './analysisPhaseState';
import { AnalysisStatusView } from './AnalysisStatusView';
import '../../styles/cameraPreview.css';

interface AnalysisPhaseProps {
  unanalyzedData: UnanalyzedSessionData;
  layout: KeyboardLayout;
  onAnalysisComplete: (data: SessionData) => void;
  onReplayCapture?: (fixture: ReplayFixture) => void;
  onDiscard: () => void;
}

/**
 * Workers that an unfinished run has used. Their queued results and hand-count
 * option could leak into the next run, so it gets a new worker instead.
 */
const usedWorkers = new WeakSet<Worker>();

export const AnalysisPhase: React.FC<AnalysisPhaseProps> = ({
  unanalyzedData,
  layout,
  onAnalysisComplete,
  onReplayCapture,
  onDiscard,
}) => {
  const { t } = useLanguage();
  const { worker, isWorkerReady, workerError, isWorkerSlow, delegate, restartWorker } = useWorker();
  const [state, dispatch] = useReducer(analysisRunReducer, INITIAL_RUN_STATE);
  const [saveFailure, setSaveFailure] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const runRef = useRef<OfflineAnalysisRun | null>(null);
  const isRunning = state.run === 'running';

  useEffect(() => {
    if (!unanalyzedData.blob || !isRunning) return;
    // A restart earlier in this commit leaves `worker` pointing at the terminated one.
    if (!isWorkerReady || !worker || worker !== getWorkerSnapshot().worker) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    if (usedWorkers.has(worker)) {
      restartWorker();
      return;
    }

    const run = runOfflineAnalysis({
      unanalyzedData,
      layout,
      worker,
      video,
      canvas,
      onProgress: (update) => {
        // Not marked at the start: StrictMode's immediate cancel must not restart the worker.
        if (update.status === 'analyzing') usedWorkers.add(worker);
        dispatch({ type: 'progress', update });
      },
      onComplete: (data) => {
        usedWorkers.delete(worker);
        onAnalysisComplete(data);
      },
      onError: (error) => {
        usedWorkers.add(worker);
        dispatch({ type: 'failed', message: error.message });
      },
      onReplayCapture,
    });
    runRef.current = run;

    return () => {
      // StrictMode の二重エフェクトや依存変化での再実行時は、キャンセルして
      // 再実行側が最初からやり直す。
      runRef.current = null;
      run.cancel();
    };
  }, [isRunning, isWorkerReady, worker, restartWorker, unanalyzedData, layout, onAnalysisComplete, onReplayCapture]);

  const handleCancel = () => {
    if (runRef.current && worker) {
      usedWorkers.add(worker);
      runRef.current.cancel();
    }
    dispatch({ type: 'cancelled' });
  };

  const restart = (needsNewWorker: boolean) => {
    setSaveFailure(null);
    dispatch({ type: 'restarted' });
    if (needsNewWorker) restartWorker();
  };

  const handleSave = () => {
    try {
      const url = URL.createObjectURL(encodePendingSession(unanalyzedData, layout));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `spartan-pending-${Date.now()}${PENDING_SESSION_EXTENSION}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setSaveFailure(null);
    } catch (error) {
      console.error('Failed to save the pending session:', error);
      setSaveFailure(error instanceof Error ? error.message : String(error));
    }
  };

  if (!unanalyzedData.blob) {
    return (
      <div className="analysis-phase">
        <h2 className="analysis-title">{t('analysis.title')}</h2>
        <p className="analysis-status" role="status">{t('dashboard.noVideoCannotJudge')}</p>
      </div>
    );
  }

  const failure = workerError !== null
    ? { source: 'model' as const, detail: workerError }
    : state.failure !== null
      ? { source: 'video' as const, detail: state.failure }
      : null;

  return (
    <div className="analysis-phase">
      <h2 className="analysis-title">{t('analysis.title')}</h2>
      <AnalysisStatusView
        screen={resolveAnalysisScreen(state.run, {
          isReady: isWorkerReady,
          isSlow: isWorkerSlow,
          error: workerError,
        })}
        status={state.status}
        progress={state.progress}
        etaSeconds={state.etaSeconds}
        failure={failure}
        saveFailure={saveFailure}
        onCancel={handleCancel}
        onRetry={() => restart(true)}
        onStartAgain={() => restart(workerError !== null)}
        onSave={handleSave}
        onDiscard={onDiscard}
      />
      {delegate === 'CPU' && <p className="cpu-delegate-note">{t('worker.cpuNote')}</p>}

      {/* Mounted in every state: reruns reuse them. */}
      <video
        ref={videoRef}
        className="analysis-hidden-video"
        muted
        playsInline
      />
      <canvas ref={canvasRef} className="analysis-hidden-canvas" />
    </div>
  );
};
