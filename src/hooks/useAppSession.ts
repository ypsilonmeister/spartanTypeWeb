import { useCallback, useMemo, useReducer } from 'react';
import type { LayoutPresetId } from '../assets/layoutTemplates';
import { useKeyboardLayout } from './useKeyboardLayout';
import { loadCalibration, saveCalibration } from '../utils/calibrationStorage';
import type {
  CalibrationCameraSize,
  CalibrationHomography,
  CalibrationQuality,
  CameraSource,
} from '../types/calibration';
import type { SessionData, UnanalyzedSessionData } from '../types/session';
import type { KeyboardLayout } from '../types/kle';
import type { PendingSession } from '../utils/pendingSession';

export type AppMode = 'calibration' | 'trainer' | 'dashboard';

export interface AppSessionState {
  layoutPresetId: LayoutPresetId | 'custom';
  homography: CalibrationHomography | null;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationCameraSource?: CameraSource;
  calibrationQuality?: CalibrationQuality;
  mode: AppMode;
  unanalyzedData: UnanalyzedSessionData | null;
  analyzedData: SessionData | null;
  recordingBlob: Blob | null;
  /** Layout saved with a loaded pending session; overrides the current one on the dashboard. */
  sessionLayout?: KeyboardLayout;
  /** Changes with every session that needs analysis, to reset the analysis screen. */
  sessionId: number;
  customLayoutData: unknown | null;
  customLayoutIsSplit: boolean;
}

interface CalibrationCompletePayload {
  presetId: string;
  calibration: CalibrationHomography;
  cameraSize?: CalibrationCameraSize;
  cameraSource?: CameraSource;
  customData?: unknown;
  customIsSplit?: boolean;
  calibrationQuality?: CalibrationQuality;
}

type AppSessionAction =
  | { type: 'showCalibration' }
  | { type: 'showTrainer' }
  | { type: 'showDashboard' }
  | { type: 'calibrationComplete'; payload: CalibrationCompletePayload }
  | { type: 'sessionComplete'; payload: UnanalyzedSessionData | SessionData }
  | { type: 'analysisComplete'; payload: SessionData }
  | { type: 'sessionLoaded'; payload: SessionData }
  | { type: 'pendingSessionLoaded'; payload: PendingSession }
  | { type: 'discardSession' };

function createInitialState(): AppSessionState {
  const savedConfig = loadCalibration();

  return {
    layoutPresetId: savedConfig ? (savedConfig.layoutPresetId as LayoutPresetId | 'custom') : 'us-standard',
    homography: savedConfig ? savedConfig.homography : null,
    calibrationCameraSize: savedConfig?.cameraSize,
    calibrationCameraSource: savedConfig?.cameraSource,
    calibrationQuality: savedConfig?.calibrationQuality,
    mode: savedConfig ? 'trainer' : 'calibration',
    unanalyzedData: null,
    analyzedData: null,
    recordingBlob: null,
    sessionId: 0,
    customLayoutData: savedConfig?.customLayoutData || null,
    customLayoutIsSplit: savedConfig?.customLayoutIsSplit || false,
  };
}

export function reducer(state: AppSessionState, action: AppSessionAction): AppSessionState {
  switch (action.type) {
    case 'showCalibration':
      return {
        ...state,
        unanalyzedData: null,
        analyzedData: null,
        recordingBlob: null,
        sessionLayout: undefined,
        mode: 'calibration',
      };
    case 'showTrainer':
      if (!state.homography) return state;
      return {
        ...state,
        unanalyzedData: null,
        analyzedData: null,
        recordingBlob: null,
        sessionLayout: undefined,
        mode: 'trainer',
      };
    case 'showDashboard':
      return {
        ...state,
        mode: 'dashboard',
      };
    case 'calibrationComplete':
      return {
        ...state,
        layoutPresetId: action.payload.presetId as LayoutPresetId | 'custom',
        homography: action.payload.calibration,
        calibrationCameraSize: action.payload.cameraSize,
        calibrationCameraSource: action.payload.cameraSource,
        calibrationQuality: action.payload.calibrationQuality,
        customLayoutData:
          action.payload.customData !== undefined
            ? action.payload.customData
            : state.customLayoutData,
        customLayoutIsSplit:
          action.payload.customIsSplit !== undefined
            ? action.payload.customIsSplit
            : state.customLayoutIsSplit,
        unanalyzedData: null,
        analyzedData: null,
        recordingBlob: null,
        sessionLayout: undefined,
        mode: 'trainer',
      };
    case 'sessionComplete':
      if ('frames' in action.payload) {
        return {
          ...state,
          analyzedData: action.payload,
          unanalyzedData: null,
          recordingBlob: null,
          sessionLayout: undefined,
          mode: 'dashboard',
        };
      }

      return {
        ...state,
        unanalyzedData: action.payload,
        analyzedData: null,
        recordingBlob: action.payload.blob,
        sessionLayout: undefined,
        sessionId: state.sessionId + 1,
        mode: 'dashboard',
      };
    case 'analysisComplete':
      return {
        ...state,
        analyzedData: action.payload,
        unanalyzedData: null,
        mode: 'dashboard',
      };
    case 'sessionLoaded':
      return {
        ...state,
        analyzedData: action.payload,
        unanalyzedData: null,
        recordingBlob: null,
        sessionLayout: undefined,
        mode: 'dashboard',
      };
    case 'pendingSessionLoaded':
      return {
        ...state,
        unanalyzedData: action.payload.data,
        analyzedData: null,
        recordingBlob: action.payload.data.blob,
        sessionLayout: action.payload.layout,
        sessionId: state.sessionId + 1,
        mode: 'dashboard',
      };
    case 'discardSession':
      return {
        ...state,
        unanalyzedData: null,
        analyzedData: null,
        recordingBlob: null,
        sessionLayout: undefined,
        // Without a calibration the trainer cannot be shown.
        mode: state.homography ? 'trainer' : 'calibration',
      };
    default:
      return state;
  }
}

export function useAppSession() {
  const [state, dispatch] = useReducer(reducer, undefined, createInitialState);
  const layout = useKeyboardLayout(
    state.layoutPresetId,
    state.customLayoutData,
    state.customLayoutIsSplit
  );

  const handleCalibrationComplete = useCallback((
    presetId: string,
    calibration: CalibrationHomography,
    cameraSize?: CalibrationCameraSize,
    customData?: unknown,
    customIsSplit?: boolean,
    calibrationQuality?: CalibrationQuality,
    cameraSource?: CameraSource
  ) => {
    saveCalibration({
      layoutPresetId: presetId,
      homography: calibration,
      cameraSize,
      cameraSource,
      customLayoutData: customData,
      customLayoutIsSplit: customIsSplit,
      calibrationQuality,
    });
    dispatch({
      type: 'calibrationComplete',
      payload: {
        presetId,
        calibration,
        cameraSize,
        cameraSource,
        customData,
        customIsSplit,
        calibrationQuality,
      },
    });
  }, []);

  const actions = useMemo(() => ({
    showCalibration: () => dispatch({ type: 'showCalibration' }),
    showTrainer: () => dispatch({ type: 'showTrainer' }),
    showDashboard: () => dispatch({ type: 'showDashboard' }),
    handleCalibrationComplete,
    handleSessionComplete: (data: UnanalyzedSessionData | SessionData) => {
      dispatch({ type: 'sessionComplete', payload: data });
    },
    handleAnalysisComplete: (data: SessionData) => {
      dispatch({ type: 'analysisComplete', payload: data });
    },
    handleSessionLoaded: (data: SessionData) => {
      dispatch({ type: 'sessionLoaded', payload: data });
    },
    handlePendingSessionLoaded: (session: PendingSession) => {
      dispatch({ type: 'pendingSessionLoaded', payload: session });
    },
    discardSession: () => dispatch({ type: 'discardSession' }),
  }), [handleCalibrationComplete]);

  return {
    ...state,
    layout,
    actions,
  };
}
