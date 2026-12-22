import type { HomographyMatrix } from './geometry';
import type { HandSide } from './session';

export type CalibrationHomography =
  | HomographyMatrix
  | { left: HomographyMatrix; right: HomographyMatrix; isSplit: true };

export interface CalibrationCameraSize {
  width: number;
  height: number;
}

export interface CalibrationQuality {
  version: 1;
  thresholdU: number;
  maxResidualU: number;
  rmsResidualU: number;
  /** false はしきい値超過のまま「このまま使う」を選んだことを表す。 */
  passed: boolean;
  manuallyAdjusted: boolean;
  anchors: {
    key: string;
    hand: HandSide;
    finger: string;
    residualU: number;
    spreadU: number;
    sampleCount: number;
  }[];
}

export interface CalibrationConfig {
  layoutPresetId: string;
  homography: CalibrationHomography;
  cameraSize?: CalibrationCameraSize;
  customLayoutData?: unknown;
  customLayoutIsSplit?: boolean;
  /** 無い場合は「未計測」であり、良好という意味ではない。 */
  calibrationQuality?: CalibrationQuality;
}
