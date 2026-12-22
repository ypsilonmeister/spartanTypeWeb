import type { Point } from './geometry';
import type { ResolvedAnchor } from '../utils/calibrationAnchors';

export type CalibrationPhase = 'select' | 'home' | 'corners' | 'complete';

export interface CapturedPoint {
  anchor: ResolvedAnchor;
  camera: Point;
  /** サンプリング中の指先のばらつき (p90, U)。 */
  spreadU: number;
  sampleCount: number;
  /** ドラッグで手動調整した点。 */
  adjusted?: boolean;
}

export type CaptureStatus =
  | { stage: 'idle' }
  | { stage: 'countdown'; secondsLeft: number }
  | { stage: 'sampling' };
