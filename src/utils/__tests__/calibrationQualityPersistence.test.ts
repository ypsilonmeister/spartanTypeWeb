import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCalibration, saveCalibration } from '../calibrationStorage';
import { TypingSession } from '../../domain/typingSession';
import { runOfflineAnalysis } from '../../infra/offlineAnalyzer';
import type { CalibrationQuality } from '../../types/calibration';
import type { SessionData } from '../../types/session';

const homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const layout = { keys: [], width: 0, height: 0 };
const quality: CalibrationQuality = {
  version: 1,
  thresholdU: 0.3,
  maxResidualU: 0.4,
  rmsResidualU: 0.2,
  passed: false,
  manuallyAdjusted: true,
  anchors: [],
};

describe('calibration quality persistence', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('survives save and load, and old configs still load', () => {
    saveCalibration({ layoutPresetId: 'us-split', homography, calibrationQuality: quality });
    expect(loadCalibration()?.calibrationQuality).toEqual(quality);
    saveCalibration({ layoutPresetId: 'us-split', homography });
    expect(loadCalibration()).not.toBeNull();
    expect(loadCalibration()?.calibrationQuality).toBeUndefined();
  });

  it('round-trips the camera source, loads old configs and drops invalid values', () => {
    const base = { layoutPresetId: 'us-split', homography };
    for (const cameraSource of ['local', 'remote'] as const) {
      saveCalibration({ ...base, cameraSource });
      expect(loadCalibration()?.cameraSource).toBe(cameraSource);
    }
    saveCalibration(base);
    expect(loadCalibration()).toEqual(base);
    saveCalibration({ ...base, cameraSource: 'usb' as never });
    expect(loadCalibration()).toEqual(base);
  });

  it('is exported by the realtime route and omitted when absent', () => {
    const exported = (q?: CalibrationQuality) =>
      JSON.parse(new TypingSession(layout, homography, undefined, q).exportSession()) as SessionData;
    expect(exported(quality).calibrationQuality).toEqual(quality);
    expect(exported()).not.toHaveProperty('calibrationQuality');
  });

  it('is exported by the offline route without a recording', () => {
    const onComplete = vi.fn();
    runOfflineAnalysis({
      unanalyzedData: { blob: null, keystrokes: [], homography, calibrationQuality: quality },
      layout,
      worker: {} as Worker,
      video: {} as HTMLVideoElement,
      canvas: {} as HTMLCanvasElement,
      onProgress: vi.fn(),
      onComplete,
      onError: vi.fn(),
    });
    expect(onComplete.mock.calls[0][0].calibrationQuality).toEqual(quality);
  });
});
