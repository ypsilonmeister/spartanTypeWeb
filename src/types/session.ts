import type { Point } from './geometry';
import type { CalibrationHomography, CalibrationCameraSize, CalibrationQuality } from './calibration';
import type { KeyboardLayout } from './kle';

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
  /** Absent in files exported before the field was introduced. */
  schemaVersion?: number;
  /** Layout the keystrokes were judged against. Absent in legacy files. */
  layout?: KeyboardLayout;
  homography: CalibrationHomography;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationQuality?: CalibrationQuality;
  frames: FrameLog[];
  keystrokes: KeystrokeLog[];
}

export interface UnanalyzedSessionData {
  blob: Blob | null;
  recordingDurationMs?: number;
  keystrokes: KeystrokeLog[];
  homography: CalibrationHomography;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationQuality?: CalibrationQuality;
  isMirrored?: boolean;
}
