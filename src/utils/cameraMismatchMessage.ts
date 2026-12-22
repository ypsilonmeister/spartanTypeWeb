import type { CameraMismatch } from '../domain/cameraCompatibility';
import type { CalibrationCameraSize, CameraSource } from '../types/calibration';

export interface CameraMismatchDetail {
  reason: CameraMismatch;
  calibratedSize?: CalibrationCameraSize;
  currentSize?: CalibrationCameraSize | null;
  calibratedSource?: CameraSource;
}

export function formatCameraMismatch(
  { reason, calibratedSize, currentSize, calibratedSource }: CameraMismatchDetail,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  if (reason === 'source') {
    return t(
      calibratedSource === 'remote'
        ? 'trainer.cameraMismatch.sourceRemote'
        : 'trainer.cameraMismatch.sourceLocal'
    );
  }
  const text = (size?: CalibrationCameraSize | null) =>
    size ? `${size.width}x${size.height}` : '?';
  return t('trainer.cameraMismatch.aspect', {
    calibrated: text(calibratedSize),
    current: text(currentSize),
  });
}
