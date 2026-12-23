import type React from 'react';
import { useLanguage } from '../../hooks/useLanguage';
import type { HandLandmarkerDelegate } from '../../infra/createHandLandmarker';
import { CameraSourceSelector } from '../camera/CameraSourceSelector';
import type { CameraSource, RemoteStatus } from '../../hooks/useCameraSource';
import type { CalibrationPhase } from '../../types/calibrationFlow';

interface CalibrationCameraPanelProps {
  error: string | null;
  modelError: string | null;
  delegate: HandLandmarkerDelegate | null;
  detectError: string | null;
  isReady: boolean;
  phase: CalibrationPhase;
  draggedPointIndex: number | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  cameraSource: CameraSource;
  remoteStatus: RemoteStatus;
  offer: string | null;
  onCameraSourceChange: (source: CameraSource) => void;
  onSubmitAnswer: (answer: string) => void;
  onRestartRemote: () => void;
  onCanvasPointerDown: (event: React.PointerEvent<HTMLCanvasElement>) => void;
  onCanvasPointerMove: (event: React.PointerEvent<HTMLCanvasElement>) => void;
  onCanvasPointerEnd: (event: React.PointerEvent<HTMLCanvasElement>) => void;
}

export const CalibrationCameraPanel = ({
  error,
  modelError,
  delegate,
  detectError,
  isReady,
  phase,
  draggedPointIndex,
  videoRef,
  canvasRef,
  cameraSource,
  remoteStatus,
  offer,
  onCameraSourceChange,
  onSubmitAnswer,
  onRestartRemote,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasPointerEnd,
}: CalibrationCameraPanelProps) => {
  const { t } = useLanguage();

  return (
  <div className="calibration-camera-panel">
    <div className="camera-preview-container calibration-camera-preview">
      {(error || modelError || detectError) && (
        <div className="error-message" role="alert">
          {error || (
            <>
              {t(modelError ? 'calibration.modelErrorHint' : 'calibration.detectErrorHint')}
              <br />
              {modelError || detectError}
            </>
          )}
        </div>
      )}
      {!isReady && !error && !modelError && (
        <div className="loading-message">Initializing Hand Tracker AI...</div>
      )}
      <video ref={videoRef} autoPlay playsInline muted className="calibration-hidden-video" />
      <canvas
        ref={canvasRef}
        className={`camera-canvas calibration-canvas${
          phase === 'complete' ? (draggedPointIndex !== null ? ' is-dragging' : ' is-draggable') : ''
        }`}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerEnd}
        onPointerCancel={onCanvasPointerEnd}
        onLostPointerCapture={onCanvasPointerEnd}
      />
    </div>

    {delegate === 'CPU' && <div className="cpu-delegate-note">{t('worker.cpuNote')}</div>}

    {phase === 'select' && (
      <div className="calibration-source-wrap">
        <CameraSourceSelector
          source={cameraSource}
          onSourceChange={onCameraSourceChange}
          remoteStatus={remoteStatus}
          offer={offer}
          onSubmitAnswer={onSubmitAnswer}
          onRestart={onRestartRemote}
        />
      </div>
    )}
  </div>
  );
};
