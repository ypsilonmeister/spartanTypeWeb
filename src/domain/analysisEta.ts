/**
 * Remaining time of an offline analysis. Playback and inference overlap
 * (wall ≈ max(duration / rate, inference work)), so the larger of the two wins.
 */
export interface AnalysisEtaInput {
  /** `video.duration`; MediaRecorder files may report Infinity or NaN. */
  videoDurationSec: number;
  recordingDurationMs?: number;
  currentTimeSec: number;
  playbackRate: number;
  /** Targets not yet settled, including frames still in the inference queue. */
  remainingTargets: number;
  /** Inference time spent on `timedTargets` targets. */
  inferenceMs: number;
  timedTargets: number;
}

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** null means there is not enough data to estimate yet. */
export function estimateRemainingMs({
  videoDurationSec,
  recordingDurationMs,
  currentTimeSec,
  playbackRate,
  remainingTargets,
  inferenceMs,
  timedTargets,
}: AnalysisEtaInput): number | null {
  const durationMs = isPositive(videoDurationSec) ? videoDurationSec * 1000 : recordingDurationMs;
  if (durationMs === undefined || !isPositive(durationMs)) return null;

  let inferenceRemainingMs = 0;
  if (remainingTargets > 0) {
    if (timedTargets <= 0) return null;
    inferenceRemainingMs = remainingTargets * (inferenceMs / timedTargets);
  }

  const currentMs = Number.isFinite(currentTimeSec) ? currentTimeSec * 1000 : 0;
  const playbackRemainingMs = Math.max(0, durationMs - currentMs) / playbackRate;
  return Math.max(playbackRemainingMs, inferenceRemainingMs);
}
