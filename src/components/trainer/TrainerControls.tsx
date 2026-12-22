import { CameraSourceSelector } from '../camera/CameraSourceSelector';
import { useLanguage } from '../../hooks/useLanguage';
import {
  getRecordingUnavailableTranslationKey,
  type RecordingCapability,
} from '../../utils/mediaRecording';
import type { HomeCheckState } from '../../hooks/useHomePositionCheck';
import type { CameraSource, RemoteStatus } from '../../hooks/useCameraSource';
import type { PracticeCategory } from '../../types/practice';
import type { HandLandmarkerDelegate } from '../../infra/createHandLandmarker';
import {
  formatCameraMismatch,
  type CameraMismatchDetail,
} from '../../utils/cameraMismatchMessage';

interface TrainerControlsProps {
  hasCalibration: boolean;
  isRecording: boolean;
  isStartingRecording?: boolean;
  cameraSource: CameraSource;
  remoteStatus: RemoteStatus;
  offer: string | null;
  onCameraSourceChange: (source: CameraSource) => void;
  onSubmitAnswer: (answer: string) => void;
  onRestartRemote: () => void;
  practiceCategory: PracticeCategory;
  practiceCategoryLabels: Record<PracticeCategory, string>;
  onPracticeCategoryChange: (category: PracticeCategory) => void;
  analysisMode: 'offline' | 'realtime';
  onAnalysisModeChange: (mode: 'offline' | 'realtime') => void;
  isWorkerReady: boolean;
  workerError: string | null;
  delegate: HandLandmarkerDelegate | null;
  onRetryWorker: () => void;
  recordingCapability: RecordingCapability;
  onToggleRecording: () => void;
  cameraMismatch?: CameraMismatchDetail | null;
  onRecalibrate?: () => void;
  homeCheck?: HomeCheckState | null;
}

export const TrainerControls = ({
  hasCalibration,
  isRecording,
  isStartingRecording = false,
  cameraSource,
  remoteStatus,
  offer,
  onCameraSourceChange,
  onSubmitAnswer,
  onRestartRemote,
  practiceCategory,
  practiceCategoryLabels,
  onPracticeCategoryChange,
  analysisMode,
  onAnalysisModeChange,
  isWorkerReady,
  workerError,
  delegate,
  onRetryWorker,
  recordingCapability,
  onToggleRecording,
  cameraMismatch = null,
  onRecalibrate,
  homeCheck = null,
}: TrainerControlsProps) => {
  const { t } = useLanguage();
  const isControlLocked = isRecording || isStartingRecording;
  const isOfflineUnavailable =
    analysisMode === 'offline' && !isControlLocked && !recordingCapability.available;

  return (
  <div className="trainer-control-panel">
    {cameraMismatch ? (
      <div className="trainer-camera-mismatch" role="alert">
        <span>{formatCameraMismatch(cameraMismatch, t)}</span>
        {!isControlLocked && (
          <button type="button" className="trainer-recalibrate-btn" onClick={onRecalibrate}>
            {t('trainer.recalibrate')}
          </button>
        )}
      </div>
    ) : (
      hasCalibration && (
        <div className="trainer-calibration-status">
          {t('trainer.calibrationActive')}
        </div>
      )
    )}

    {isRecording && homeCheck && !cameraMismatch && (
      <div className={`trainer-home-check is-${homeCheck.status}`} role="status">
        {t(
          `trainer.homeCheck.${homeCheck.status}`,
          homeCheck.status === 'shifted' ? { offset: homeCheck.offsetU.toFixed(1) } : undefined
        )}
      </div>
    )}

    {!isControlLocked && (
      <CameraSourceSelector
        source={cameraSource}
        onSourceChange={onCameraSourceChange}
        remoteStatus={remoteStatus}
        offer={offer}
        onSubmitAnswer={onSubmitAnswer}
        onRestart={onRestartRemote}
      />
    )}

    <div className="trainer-mode-selector">
      <label className="trainer-mode-label">
        {t('trainer.practiceCategory')}
      </label>
      <div className="trainer-category-toggle">
        {(Object.keys(practiceCategoryLabels) as PracticeCategory[]).map(cat => (
          <button
            key={cat}
            disabled={isControlLocked}
            onClick={() => onPracticeCategoryChange(cat)}
            className={`trainer-category-btn${practiceCategory === cat ? ' is-active' : ''}`}
          >
            {practiceCategoryLabels[cat]}
          </button>
        ))}
      </div>
    </div>

    <div className="trainer-mode-selector">
      <label className="trainer-mode-label">
        {t('trainer.analysisMode')}
      </label>
      <div className="trainer-mode-toggle">
        <button
          disabled={isControlLocked}
          onClick={() => onAnalysisModeChange('offline')}
          className={`trainer-mode-btn${analysisMode === 'offline' ? ' is-active' : ''}`}
        >
          {t('trainer.modeOffline')}
        </button>
        <button
          disabled={isControlLocked}
          onClick={() => onAnalysisModeChange('realtime')}
          className={`trainer-mode-btn${analysisMode === 'realtime' ? ' is-active' : ''}`}
        >
          {t('trainer.modeRealtime')}
        </button>
      </div>
      {!isWorkerReady && !workerError && analysisMode === 'realtime' && (
        <div className="trainer-model-loading">
          {t('trainer.modelLoading')}
        </div>
      )}
      {workerError && (
        <div className="trainer-worker-error" role="alert">
          <div>
            {t(analysisMode === 'offline' ? 'worker.failedOffline' : 'worker.failedRealtime')}
          </div>
          <div className="trainer-worker-error-reason">{workerError}</div>
          <button type="button" className="worker-retry-btn" onClick={onRetryWorker}>
            {t('worker.retry')}
          </button>
        </div>
      )}
      {delegate === 'CPU' && <div className="cpu-delegate-note">{t('worker.cpuNote')}</div>}
    </div>

    {isOfflineUnavailable && (
      <div className="trainer-recording-unavailable" role="status">
        {t(getRecordingUnavailableTranslationKey(recordingCapability.reason))}
      </div>
    )}

    <button
      onClick={onToggleRecording}
      // 録画中は停止ボタンなので、何があっても無効にしない。
      disabled={
        !isRecording &&
        (!!cameraMismatch ||
          (analysisMode === 'realtime' && !isWorkerReady) ||
          isOfflineUnavailable ||
          isStartingRecording)
      }
      className={`trainer-record-btn${isRecording ? ' is-recording' : ''}`}
    >
      {isRecording ? t('trainer.stopBtn') : t('trainer.startBtn')}
    </button>

    {isRecording && (
      <div className="trainer-recording-hint">
        {t('trainer.recordingHintLine1')}<br />
        {t('trainer.recordingHintLine2')}
      </div>
    )}
  </div>
  );
};
