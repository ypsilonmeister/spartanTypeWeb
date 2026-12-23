import { describe, expect, it } from 'vitest';
import { estimateRemainingMs, type AnalysisEtaInput } from '../analysisEta';

const base: AnalysisEtaInput = {
  videoDurationSec: 30,
  currentTimeSec: 0,
  playbackRate: 3,
  remainingTargets: 10,
  inferenceMs: 400,
  timedTargets: 2,
};
const estimate = (patch: Partial<AnalysisEtaInput>) => estimateRemainingMs({ ...base, ...patch });

describe('estimateRemainingMs', () => {
  it('takes the playback time when it is larger', () => {
    expect(estimate({})).toBe(10_000);
  });

  it('takes the inference time when it is larger', () => {
    expect(estimate({ remainingTargets: 100 })).toBe(20_000);
  });

  it('cannot estimate without a sample or a duration', () => {
    expect(estimate({ timedTargets: 0, inferenceMs: 0 })).toBeNull();
    expect(estimate({ videoDurationSec: Infinity })).toBeNull();
  });

  it('uses the recording duration when the video reports none', () => {
    expect(estimate({ videoDurationSec: Infinity, recordingDurationMs: 60_000 })).toBe(20_000);
  });

  it('needs no sample when no targets remain', () => {
    expect(estimate({ remainingTargets: 0, timedTargets: 0, inferenceMs: 0 })).toBe(10_000);
  });

  it('never goes negative', () => {
    expect(estimate({ currentTimeSec: 40, remainingTargets: 0 })).toBe(0);
  });
});

describe('without playback (keystroke stills)', () => {
  it('needs no duration: only the inference work remains', () => {
    expect(estimateRemainingMs({ remainingTargets: 10, inferenceMs: 300, timedTargets: 2 })).toBe(1500);
    expect(estimateRemainingMs({ remainingTargets: 0, inferenceMs: 0, timedTargets: 0 })).toBe(0);
  });

  it('is unknown until a target has been timed', () => {
    expect(estimateRemainingMs({ remainingTargets: 10, inferenceMs: 0, timedTargets: 0 })).toBeNull();
  });
});
