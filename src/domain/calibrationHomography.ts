import { computeHomographyLS } from '../utils/homography';
import type { CalibrationHomography } from '../types/calibration';
import type { CapturedPoint } from '../types/calibrationFlow';
import type { Point } from '../types/geometry';

/**
 * Solves the homography from captured anchor points; split layouts get one matrix per hand.
 * Returns null when a matrix has fewer than 4 points or cannot be solved.
 */
export function computeCalibrationHomography(
  captured: CapturedPoint[],
  isSplit: boolean
): CalibrationHomography | null {
  const valid = captured.filter((c) => c.anchor.target !== null);
  const solve = (points: CapturedPoint[]) =>
    computeHomographyLS(
      points.map((c) => c.camera),
      points.map((c) => c.anchor.target as Point)
    );

  if (!isSplit) return valid.length < 4 ? null : solve(valid);

  const leftPts = valid.filter((c) => c.anchor.hand === 'Left');
  const rightPts = valid.filter((c) => c.anchor.hand === 'Right');
  if (leftPts.length < 4 || rightPts.length < 4) return null;

  const left = solve(leftPts);
  const right = solve(rightPts);
  return left && right ? { left, right, isSplit: true } : null;
}
