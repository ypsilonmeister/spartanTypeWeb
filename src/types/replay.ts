import type { CalibrationCameraSize, CalibrationHomography } from './calibration';
import type { KeyboardLayout } from './kle';
import type { FrameSourceKind, HandData, HandSide } from './session';

export type FingerName = `${HandSide}${'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Pinky'}`;

export interface ReplayFrame {
  timestamp: number;
  /** Full-frame normalized coordinates, after uncrop and hand merging. */
  hands: HandData[];
}

export interface ReplayKeystroke {
  timestamp: number;
  key: string;
  code: string;
}

/** Cached MediaPipe landmarks of one session. Verdicts are not stored: replay recomputes them. */
export interface ReplayFixture {
  version: 1;
  provenance: 'synthetic' | 'recorded';
  /** For recorded data: camera angle, lighting, keyboard. */
  description: string;
  layout: KeyboardLayout;
  homography: CalibrationHomography;
  calibrationCameraSize?: CalibrationCameraSize;
  frameSize: { width: number; height: number };
  isMirrored: boolean;
  /** 記録時に測った原点差 (ms)。frames には加算済みなので、リプレイでは適用しない。 */
  videoOriginOffsetMs?: number;
  /** Absent means 'video'. */
  frameSource?: FrameSourceKind;
  frames: ReplayFrame[];
  keystrokes: ReplayKeystroke[];
  /** Finger actually used, one per keystroke; null = unlabelled. */
  labels: FingerName[] | null;
}
