import type { CalibrationCameraSize, CameraSource } from '../types/calibration';

/** 幅/高さ比の許容相対差。偶数丸め (854x480 など) を吸収し、16:9 と 16:10 は区別する。 */
export const ASPECT_TOLERANCE = 0.01;

export type CameraMismatch = 'source' | 'aspect';
export type StartBlock = CameraMismatch | 'no-frame';

/** 無い値は「不明」として、その比較を省く。 */
export interface CalibratedCamera {
  size?: CalibrationCameraSize;
  source?: CameraSource;
}

export interface CurrentCamera {
  size: CalibrationCameraSize | null;
  source: CameraSource;
}

export function isUsableSize(
  size: CalibrationCameraSize | null | undefined
): size is CalibrationCameraSize {
  return (
    !!size &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
  );
}

/** 解像度だけの違いは正規化座標で吸収されるので、ソースと縦横比だけを比べる。 */
export function findCameraMismatch(
  calibrated: CalibratedCamera,
  current: CurrentCamera
): CameraMismatch | null {
  if (calibrated.source && calibrated.source !== current.source) return 'source';
  if (!isUsableSize(calibrated.size) || !isUsableSize(current.size)) return null;

  const ratio =
    current.size.width / current.size.height / (calibrated.size.width / calibrated.size.height);
  return Math.abs(ratio - 1) > ASPECT_TOLERANCE ? 'aspect' : null;
}

/** セッションを開始できない理由。'no-frame' はオフラインモードのみ。 */
export function findStartBlock(
  calibrated: CalibratedCamera,
  current: CurrentCamera,
  mode: 'offline' | 'realtime'
): StartBlock | null {
  const mismatch = findCameraMismatch(calibrated, current);
  if (mismatch) return mismatch;
  return mode === 'offline' && !isUsableSize(current.size) ? 'no-frame' : null;
}
