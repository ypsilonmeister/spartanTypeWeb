import type { Point } from './geometry';
import type { CalibrationHomography, CalibrationCameraSize, CalibrationQuality } from './calibration';

export type HandSide = 'Left' | 'Right';

export interface HandData {
  landmarks: { x: number, y: number, z: number, visibility?: number }[];
  handedness: HandSide;
}

export interface FrameLog {
  timestamp: number;
  mappedTips: Record<string, Point>; // e.g. { 'LeftThumb': {x,y}, 'RightIndex': {x,y} }
}

export interface KeystrokeLog {
  timestamp: number;
  key: string;
  code: string;
  predictedFinger?: string;
  expectedFinger?: string | string[];
  isCorrectFinger?: boolean;
  distanceU?: number;
}

export interface SessionData {
  homography: CalibrationHomography;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationQuality?: CalibrationQuality;
  frames: FrameLog[];
  keystrokes: KeystrokeLog[];
  /**
   * 録画動画の原点 − セッション開始 (ms, 符号付き)。frames の時刻はこれを加算済み。
   * 無いのは「未計測」(0 ではない)。
   */
  videoOriginOffsetMs?: number;
}

export interface UnanalyzedSessionData {
  blob: Blob | null;
  recordingDurationMs?: number;
  /** 録画動画の原点 − セッション開始 (ms, 符号付き)。未計測なら無し。 */
  videoOriginOffsetMs?: number;
  keystrokes: KeystrokeLog[];
  homography: CalibrationHomography;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationQuality?: CalibrationQuality;
  isMirrored?: boolean;
}
