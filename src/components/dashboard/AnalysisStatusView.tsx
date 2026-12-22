import { useLanguage } from '../../hooks/useLanguage';
import type { OfflineAnalysisStatus } from '../../infra/offlineAnalyzer';
import type { AnalysisScreen } from './analysisPhaseState';

interface AnalysisStatusViewProps {
  screen: AnalysisScreen;
  status: OfflineAnalysisStatus;
  progress: number;
  etaSeconds: number | null;
  /** Which part failed, with its untranslated technical detail. */
  failure: { source: 'model' | 'video'; detail: string } | null;
  saveFailure: string | null;
  onCancel: () => void;
  onRetry: () => void;
  onStartAgain: () => void;
  onSave: () => void;
  onDiscard: () => void;
}

export const AnalysisStatusView = ({
  screen,
  status,
  progress,
  etaSeconds,
  failure,
  saveFailure,
  onCancel,
  onRetry,
  onStartAgain,
  onSave,
  onDiscard,
}: AnalysisStatusViewProps) => {
  const { t } = useLanguage();

  const message = {
    loading: t('analysis.loadingModel'),
    slow: t('analysis.slow'),
    analyzing: t(`analysis.status.${status}`),
    cancelled: t('analysis.cancelled'),
    failed: '',
  }[screen];

  const eta = () => {
    if (etaSeconds === null) return t('analysis.etaEstimating');
    const m = Math.floor(etaSeconds / 60);
    return m === 0
      ? t('analysis.etaSeconds', { s: etaSeconds })
      : t('analysis.etaMinutes', { m, s: etaSeconds % 60 });
  };

  const button = (label: string, onClick: () => void, variant = '') => (
    <button type="button" className={`analysis-btn ${variant}`} onClick={onClick}>
      {t(label)}
    </button>
  );
  const canSave = screen === 'slow' || screen === 'cancelled' || screen === 'failed';

  return (
    <>
      <p className="analysis-status" role="status">{message}</p>

      {screen === 'failed' && failure && (
        <div className="analysis-error" role="alert">
          <p>{t(failure.source === 'model' ? 'analysis.modelFailed' : 'analysis.videoFailed')}</p>
          <p className="analysis-error-detail">{failure.detail}</p>
        </div>
      )}

      {screen === 'analyzing' && (
        <>
          <div
            className="analysis-progress"
            role="progressbar"
            aria-label={t('analysis.title')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div className="analysis-progress-bar" style={{ width: `${progress}%` }} />
          </div>
          <p className="analysis-meta">
            {progress}%{status === 'analyzing' && ` · ${eta()}`}
          </p>
        </>
      )}

      <div className="analysis-actions">
        {(screen === 'slow' || screen === 'failed') && button('analysis.retry', onRetry, 'is-primary')}
        {screen === 'cancelled' && button('analysis.startAgain', onStartAgain, 'is-primary')}
        {canSave && button('analysis.save', onSave)}
        {(screen === 'loading' || screen === 'slow' || screen === 'analyzing') && button('analysis.cancel', onCancel)}
        {(screen === 'cancelled' || screen === 'failed') && button('analysis.discard', onDiscard, 'is-danger')}
      </div>
      {canSave && <p className="analysis-meta">{t('analysis.saveHint')}</p>}
      {saveFailure !== null && (
        <p className="analysis-error" role="alert">{t('analysis.saveFailed', { reason: saveFailure })}</p>
      )}
    </>
  );
};
