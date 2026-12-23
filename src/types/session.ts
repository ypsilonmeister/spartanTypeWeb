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
  /** Keystroke this frame was captured for (realtime mode only). */
  keystrokeIndex?: number;
}

export interface KeystrokeLog {
  timestamp: number;
  key: string;
  code: string;
  predictedFinger?: string;
  expectedFinger?: string | string[];
  isCorrectFinger?: boolean;
  distanceU?: number;
  confidence?: number;
  undeterminedReason?: 'out-of-reach' | 'ambiguous';
}

/** どの映像源から指を判定したか。無いのは 'video'。 */
export type FrameSourceKind = 'stills' | 'video';

/** 打鍵直後のカメラ映像 1 枚。メモリ上にだけ持ち、保存も送信もしない。 */
export interface KeystrokeStill {
  /** Session time (ms, 0 = session start). Already on the keystroke clock. */
  timestampMs: number;
  /** Keystrokes that requested this frame, as indices into `keystrokes`. */
  keystrokeIndices: number[];
  /** image/jpeg */
  image: Blob;
}

export interface KeystrokeStills {
  width: number;
  height: number;
  /** Strictly ascending `timestampMs`. */
  items: KeystrokeStill[];
  /** Counts captures, not keystrokes. For the profiler only. */
  stats: {
    /** Captures not attempted because the encode queue was full. */
    skipped: number;
    /** Captures attempted but lost: createImageBitmap, encoder, or not finished by stop(). */
    failed: number;
    /** Captures triggered by the timeout. These can still succeed. */
    timeoutCaptures: number;
  };
}

/** How many of the typed keystrokes the offline analysis got through. */
export interface AnalysisCoverage {
  totalKeystrokes: number;
  processedKeystrokes: number;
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
  /**
   * 録画動画の原点 − セッション開始 (ms, 符号付き)。frames の時刻はこれを加算済み。
   * 無いのは「未計測」(0 ではない)。
   */
  videoOriginOffsetMs?: number;
  frameSource?: FrameSourceKind;
  /** Absent for realtime sessions, sessions without video and older files. */
  analysisCoverage?: AnalysisCoverage;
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
  stills?: KeystrokeStills;
}
