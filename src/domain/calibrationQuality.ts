/**
 * キャリブレーションの解と品質 (再投影残差) の計算。React / DOM には依存しない。
 */
import { computeHomographyLS } from '../utils/homography';
import { applyCalibrationHomography } from './handGeometry';
import type { CalibrationHomography, CalibrationQuality } from '../types/calibration';
import type { CapturedPoint } from '../types/calibrationFlow';
import type { Point } from '../types/geometry';

/** 最大残差の警告しきい値 (キー 1U 単位)。 */
export const MAX_RESIDUAL_U = 0.3;

export function solveCalibration(
  captured: CapturedPoint[],
  isSplit: boolean
): CalibrationHomography | null {
  const solve = (points: CapturedPoint[]) =>
    points.length < 4
      ? null
      : computeHomographyLS(
          points.map((c) => c.camera),
          points.map((c) => c.anchor.target as Point)
        );

  const valid = captured.filter((c) => c.anchor.target !== null);
  if (!isSplit) return solve(valid);

  const left = solve(valid.filter((c) => c.anchor.hand === 'Left'));
  const right = solve(valid.filter((c) => c.anchor.hand === 'Right'));
  return left && right ? { left, right, isSplit: true } : null;
}

export interface CalibrationAssessment {
  quality: CalibrationQuality;
  /** 残差が最大のアンカー (再取得の対象)。 */
  worst: CapturedPoint;
}

export function assessCalibration(
  homography: CalibrationHomography,
  captured: CapturedPoint[]
): CalibrationAssessment | null {
  const valid = captured.filter((c) => c.anchor.target !== null);
  if (valid.length === 0) return null;

  const residuals = valid.map((c) => {
    const mapped = applyCalibrationHomography(homography, c.camera, c.anchor.hand);
    const target = c.anchor.target as Point;
    return Math.hypot(mapped.x - target.x, mapped.y - target.y);
  });
  const maxResidualU = Math.max(...residuals);

  return {
    worst: valid[residuals.indexOf(maxResidualU)],
    quality: {
      version: 1,
      thresholdU: MAX_RESIDUAL_U,
      maxResidualU,
      rmsResidualU: Math.sqrt(residuals.reduce((sum, r) => sum + r * r, 0) / residuals.length),
      passed: maxResidualU <= MAX_RESIDUAL_U,
      manuallyAdjusted: captured.some((c) => c.adjusted),
      anchors: valid.map((c, i) => ({
        key: c.anchor.display,
        hand: c.anchor.hand,
        finger: c.anchor.finger,
        residualU: residuals[i],
        spreadU: c.spreadU,
        sampleCount: c.sampleCount,
      })),
    },
  };
}
