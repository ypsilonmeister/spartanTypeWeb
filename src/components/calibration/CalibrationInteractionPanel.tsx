import type { LayoutPresetId } from '../../assets/layoutTemplates';
import type { CalibrationPhase, CaptureStatus } from '../../types/calibrationFlow';
import type { CalibrationAssessment } from '../../domain/calibrationQuality';
import type { ResolvedAnchor } from '../../utils/calibrationAnchors';
import { useLanguage } from '../../hooks/useLanguage';
import { CalibrationLayoutSelectStep } from './CalibrationLayoutSelectStep';

interface CalibrationInteractionPanelProps {
  phase: CalibrationPhase;
  presetId: LayoutPresetId | 'custom';
  uploadedData: unknown;
  uploadedIsSplit: boolean;
  cornerStep: number;
  cornerAnchorsLength: number;
  currentCorner: ResolvedAnchor | undefined;
  cornerInstruction: string;
  captureStatus: CaptureStatus;
  /** 完了画面で null なら解の計算に失敗している。 */
  assessment: CalibrationAssessment | null;
  onRecapture: () => void;
  onPresetChange: (presetId: LayoutPresetId | 'custom') => void;
  onUploadedIsSplitChange: (isSplit: boolean) => void;
  onFileUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onStartCalibration: () => void;
  onCaptureHome: () => void;
  onCaptureCorner: () => void;
  onComplete: () => void;
  onReset: () => void;
}

export const CalibrationInteractionPanel = ({
  phase,
  presetId,
  uploadedData,
  uploadedIsSplit,
  cornerStep,
  cornerAnchorsLength,
  currentCorner,
  cornerInstruction,
  captureStatus,
  assessment,
  onRecapture,
  onPresetChange,
  onUploadedIsSplitChange,
  onFileUpload,
  onStartCalibration,
  onCaptureHome,
  onCaptureCorner,
  onComplete,
  onReset,
}: CalibrationInteractionPanelProps) => {
  const { t } = useLanguage();
  const isCapturing = captureStatus.stage !== 'idle';
  const quality = assessment?.quality;
  const handName = (hand: 'Left' | 'Right') =>
    t(hand === 'Left' ? 'calibration.handLeft' : 'calibration.handRight');

  const captureProgress = isCapturing && (
    <div className="calibration-capture-status" role="status">
      {captureStatus.stage === 'countdown' ? (
        <>
          <span className="calibration-countdown">{captureStatus.secondsLeft}</span>
          <span>{t('calibration.countdownHint')}</span>
        </>
      ) : (
        <span>{t('calibration.sampling')}</span>
      )}
    </div>
  );

  return (
  <div className="calibration-card">
    {phase === 'select' && (
      <CalibrationLayoutSelectStep
        presetId={presetId}
        uploadedData={uploadedData}
        uploadedIsSplit={uploadedIsSplit}
        onPresetChange={onPresetChange}
        onUploadedIsSplitChange={onUploadedIsSplitChange}
        onFileUpload={onFileUpload}
        onStartCalibration={onStartCalibration}
      />
    )}

    {phase === 'home' && (
      <div>
        <div className="calibration-step-label is-magenta">
          {t('calibration.step2Label')}
        </div>
        <h2 className="calibration-step-title">
          {t('calibration.step2Title')}
        </h2>
        <p className="calibration-copy">
          {t('calibration.step2CopyPre')}<b>F D S A</b>{t('calibration.step2CopyMid')}<b>J K L ;</b>{t('calibration.step2CopySuf')}
        </p>
        {captureProgress}
        <button
          disabled={isCapturing}
          onClick={onCaptureHome}
          className="calibration-btn is-magenta"
        >
          {t('calibration.captureHomeBtn')}
        </button>
        <p className="calibration-helper">
          {t('calibration.homeHelper')}
        </p>
      </div>
    )}

    {phase === 'corners' && (
      <div>
        <div className="calibration-step-label is-magenta">
          {t('calibration.step3LabelCounted', { step: cornerStep + 1, total: cornerAnchorsLength })}
        </div>
        <h2 className="calibration-step-title">
          {currentCorner
            ? t('calibration.cornerTitle', {
                hand: currentCorner.hand === 'Left' ? t('calibration.handLeft') : t('calibration.handRight'),
                display: currentCorner.display,
              })
            : ''}
        </h2>
        <p className="calibration-copy">
          {cornerInstruction}
        </p>
        {captureProgress}
        <button
          disabled={isCapturing}
          onClick={onCaptureCorner}
          className="calibration-btn is-magenta"
        >
          {currentCorner
            ? t('calibration.captureCornerBtnFor', { display: currentCorner.display })
            : t('calibration.captureCornerBtnGeneric')}
        </button>
      </div>
    )}

    {phase === 'complete' && !assessment && (
      <div>
        <div className="calibration-step-label is-magenta">
          {t('calibration.failedLabel')}
        </div>
        <h2 className="calibration-step-title">{t('calibration.failedTitle')}</h2>
        <p className="calibration-copy">{t('calibration.failedCopy')}</p>
        <div className="calibration-action-stack">
          <button
            onClick={onReset}
            className="calibration-btn is-secondary"
          >
            {t('calibration.resetBtn')}
          </button>
        </div>
      </div>
    )}

    {phase === 'complete' && assessment && quality && (
      <div>
        <div className={`calibration-step-label ${quality.passed ? 'is-success' : 'is-warning'}`}>
          {t(quality.passed ? 'calibration.completeLabel' : 'calibration.warningLabel')}
        </div>
        <h2 className={`calibration-step-title ${quality.passed ? 'is-success' : 'is-warning'}`}>
          {t(quality.passed ? 'calibration.completeTitle' : 'calibration.warningTitle')}
        </h2>
        <p className="calibration-copy is-muted">
          {quality.passed
            ? t('calibration.completeCopy')
            : t('calibration.warningCopy', { threshold: quality.thresholdU })}
        </p>

        <p className="calibration-residual-summary">
          {t('calibration.residualSummary', {
            max: quality.maxResidualU.toFixed(2),
            rms: quality.rmsResidualU.toFixed(2),
            hand: handName(assessment.worst.anchor.hand),
            key: assessment.worst.anchor.display,
          })}
        </p>
        {quality.manuallyAdjusted && (
          <p className="calibration-helper">{t('calibration.manuallyAdjusted')}</p>
        )}
        <ul className="calibration-residual-list">
          {quality.anchors.map((a) => (
            <li
              key={`${a.hand}:${a.finger}:${a.key}`}
              className={a.residualU > quality.thresholdU ? 'is-over' : undefined}
            >
              <span>{handName(a.hand)} {a.key}</span>
              <span>{a.residualU.toFixed(2)}U</span>
            </li>
          ))}
        </ul>

        <div className="calibration-action-stack">
          {quality.passed ? (
            <button onClick={onComplete} className="calibration-btn is-success">
              {t('calibration.completeStartBtn')}
            </button>
          ) : (
            <>
              <button onClick={onRecapture} className="calibration-btn is-magenta">
                {t('calibration.recaptureBtn', {
                  hand: handName(assessment.worst.anchor.hand),
                  key: assessment.worst.anchor.display,
                })}
              </button>
              <button onClick={onComplete} className="calibration-btn is-secondary">
                {t('calibration.useAnywayBtn')}
              </button>
            </>
          )}
          <button
            onClick={onReset}
            className="calibration-btn is-secondary"
          >
            {t('calibration.resetBtn')}
          </button>
        </div>
      </div>
    )}
  </div>
  );
};
