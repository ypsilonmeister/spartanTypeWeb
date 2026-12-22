import { describe, expect, it } from 'vitest';
import { reducer, type AppSessionState } from '../useAppSession';
import type { KeyboardLayout } from '../../types/kle';
import type { SessionData, UnanalyzedSessionData } from '../../types/session';

const layout: KeyboardLayout = { width: 1, height: 1, keys: [] };
const data = { blob: new Blob(['v']), keystrokes: [], homography: [1, 0, 0, 0, 1, 0, 0, 0, 1] } as
  UnanalyzedSessionData & { blob: Blob };
const analyzed = { frames: [], keystrokes: [] } as unknown as SessionData;
const initial: AppSessionState = {
  layoutPresetId: 'us-standard',
  homography: null,
  mode: 'dashboard',
  unanalyzedData: null,
  analyzedData: null,
  recordingBlob: null,
  sessionId: 0,
  customLayoutData: null,
  customLayoutIsSplit: false,
};
const loaded = reducer(initial, { type: 'pendingSessionLoaded', payload: { data, layout } });

describe('pending session state', () => {
  it('keeps the saved layout from analysis through the heatmap', () => {
    expect(loaded).toMatchObject({ sessionLayout: layout, unanalyzedData: data, recordingBlob: data.blob, sessionId: 1 });
    expect(reducer(loaded, { type: 'analysisComplete', payload: analyzed }).sessionLayout).toBe(layout);
  });

  it.each([
    { type: 'sessionLoaded', payload: analyzed },
    { type: 'sessionComplete', payload: data },
    { type: 'sessionComplete', payload: analyzed },
    { type: 'showCalibration' },
    { type: 'discardSession' },
  ] as const)('drops it on $type', (action) => {
    expect(reducer(loaded, action).sessionLayout).toBeUndefined();
  });

  it('gives each loaded recording a new id', () => {
    expect(reducer(loaded, { type: 'pendingSessionLoaded', payload: { data, layout } }).sessionId).toBe(2);
  });

  it('discards to the trainer, or to calibration when there is none', () => {
    expect(reducer(loaded, { type: 'discardSession' }).mode).toBe('calibration');
    const calibrated = { ...loaded, homography: data.homography };
    expect(reducer(calibrated, { type: 'discardSession' })).toMatchObject({ mode: 'trainer', unanalyzedData: null });
  });
});
