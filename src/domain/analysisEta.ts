/**
 * Remaining time of an offline analysis. When analysing the video, playback and inference
 * overlap (wall ≈ max(duration / rate, inference work)), so the larger of the two wins.
 * Keystroke stills have no playback: only the inference work remains.
 */
export interface AnalysisEtaInput {
  /** Omitted when there is no playback; the video fields below are then unused. */
  playbackRate?: number;
  /** `video.duration`; MediaRecorder files may report Infinity or NaN. */
  videoDurationSec?: number;
  recordingDurationMs?: number;
  currentTimeSec?: number;
  /** Targets not yet settled, including frames still in the inference queue. */
  remainingTargets: number;
  /** Inference time spent on `timedTargets` targets. */
  inferenceMs: number;
  timedTargets: number;
}

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** null means there is not enough data to estimate yet. */
export function estimateRemainingMs({
  videoDurationSec = NaN,
  recordingDurationMs,
  currentTimeSec = 0,
  playbackRate,
  remainingTargets,
  inferenceMs,
  timedTargets,
}: AnalysisEtaInput): number | null {
  let inferenceRemainingMs = 0;
  if (remainingTargets > 0) {
    if (timedTargets <= 0) return null;
    inferenceRemainingMs = remainingTargets * (inferenceMs / timedTargets);
  }
  if (playbackRate === undefined) return inferenceRemainingMs;

  const durationMs = isPositive(videoDurationSec) ? videoDurationSec * 1000 : recordingDurationMs;
  if (durationMs === undefined || !isPositive(durationMs)) return null;

  const currentMs = Number.isFinite(currentTimeSec) ? currentTimeSec * 1000 : 0;
  const playbackRemainingMs = Math.max(0, durationMs - currentMs) / playbackRate;
  return Math.max(playbackRemainingMs, inferenceRemainingMs);
}
