import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { VirtualKeyboard } from '../common/VirtualKeyboard';
import type { KeyboardLayout } from '../../types/kle';
import { useCameraSource } from '../../hooks/useCameraSource';
import { TypingSession } from '../../domain/typingSession';
import { subscribeKeyboardCapture } from '../../infra/keyboardCapture';
import type { UnanalyzedSessionData, SessionData } from '../../types/session';
import { useWorker } from '../../hooks/useWorker';
import { usePracticeDrill } from '../../hooks/usePracticeDrill';
import { useSessionRecorder } from '../../hooks/useSessionRecorder';
import { useKeystrokeStills } from '../../hooks/useKeystrokeStills';
import { useRealtimeFeedback } from '../../hooks/useRealtimeFeedback';
import { useHomePositionCheck } from '../../hooks/useHomePositionCheck';
import { useVideoSize } from '../../hooks/useVideoSize';
import { findCameraMismatch, findStartBlock } from '../../domain/cameraCompatibility';
import { formatCameraMismatch } from '../../utils/cameraMismatchMessage';
import { useLanguage } from '../../hooks/useLanguage';
import { useToast } from '../../hooks/useToast';
import {
  detectRecordingCapability,
  getRecordingUnavailableTranslationKey,
  startOfflineSession,
} from '../../utils/mediaRecording';
import { ToastContainer } from '../common/ToastContainer';
import { PracticeWordDisplay } from './PracticeWordDisplay';
import { TrainerControls } from './TrainerControls';
import { GrowthTreeCanvas } from '../tree/GrowthTreeCanvas';
import '../../styles/cameraPreview.css';
import '../../styles/trainer.css';
import type {
  CalibrationCameraSize,
  CalibrationHomography,
  CalibrationQuality,
  CameraSource,
} from '../../types/calibration';

/**
 * この幅以上で 2 カラム (キーボード | コントロール) になる。
 * trainer.css の `@media (max-width: 999px)` と対で、横向き 10 インチタブレット
 * (CSS 幅 1098px) が縦積みに落ちないよう 1100 から下げてある。
 */
const TWO_COLUMN_MIN_WIDTH = 1000;

interface TrainerScreenProps {
  layout: KeyboardLayout;
  homography: CalibrationHomography | null;
  calibrationCameraSize?: CalibrationCameraSize;
  calibrationCameraSource?: CameraSource;
  calibrationQuality?: CalibrationQuality;
  onSessionComplete?: (data: UnanalyzedSessionData | SessionData) => void;
  onRecalibrate?: () => void;
}

export const TrainerScreen: React.FC<TrainerScreenProps> = ({
  layout,
  homography,
  calibrationCameraSize,
  calibrationCameraSource,
  calibrationQuality,
  onSessionComplete,
  onRecalibrate
}) => {
  const engineRef = useRef<TypingSession | null>(null);
  const handleKeyPressRef = useRef<(code: string, keystrokeIndex: number) => void>(() => {});

  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraSource, setCameraSource] = useState<CameraSource>('local');
  const {
    error: webcamError,
    stream,
    isMirrored,
    remoteStatus,
    offer,
    submitAnswer,
    restartRemote,
  } = useCameraSource(videoRef, cameraSource);

  const videoSize = useVideoSize(videoRef, stream);
  const calibratedCamera = { size: calibrationCameraSize, source: calibrationCameraSource };
  const mismatchReason = findCameraMismatch(calibratedCamera, {
    size: videoSize,
    source: cameraSource,
  });
  const cameraMismatch = mismatchReason && {
    reason: mismatchReason,
    calibratedSize: calibrationCameraSize,
    currentSize: videoSize,
    calibratedSource: calibrationCameraSource,
  };

  const [pressedKeyCode, setPressedKeyCode] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isStartingRecording, setIsStartingRecording] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => (
    typeof window === 'undefined' ? 1200 : window.innerWidth
  ));
  const [viewportHeight, setViewportHeight] = useState(() => (
    typeof window === 'undefined' ? 800 : window.innerHeight
  ));

  const { t } = useLanguage();
  const { toasts, showToast } = useToast();

  // MediaRecorder refs for post-session analysis
  const sessionStartRef = useRef(0);
  const isMountedRef = useRef(true);
  const isStartingRecordingRef = useRef(false);
  const activeRecordingModeRef = useRef<'offline' | 'realtime' | null>(null);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const {
    recordingCanvasRef,
    recordingCameraSizeRef,
    videoOriginRef,
    startOfflineRecording,
    stopOfflineRecording,
    stopRecordingCapture,
  } = useSessionRecorder({ videoRef, calibrationCameraSize });
  const { startStills, captureStill, stopStills, disposeStills } = useKeystrokeStills(videoRef);
  const recordingCapability = useMemo(
    () => detectRecordingCapability(stream),
    [stream]
  );

  // Analysis mode: offline (record and analyze) vs realtime (capture at keypress)
  const [analysisMode, setAnalysisMode] = useState<'offline' | 'realtime'>(() => {
    const saved = localStorage.getItem('spartan_analysis_mode');
    return (saved === 'realtime') ? 'realtime' : 'offline';
  });

  const handleSetAnalysisMode = (mode: 'offline' | 'realtime') => {
    if (isRecording || isStartingRecordingRef.current) return;
    setAnalysisMode(mode);
    localStorage.setItem('spartan_analysis_mode', mode);
  };

  const {
    worker,
    isWorkerReady,
    workerError,
    delegate,
    restartWorker,
  } = useWorker();
  const {
    realtimeFeedback,
    setRealtimeFeedback,
    captureRealtimeFrame,
  } = useRealtimeFeedback({
    analysisMode,
    worker,
    isWorkerReady,
    videoRef,
    sessionStartRef,
    engineRef,
    isMirrored,
  });

  const {
    homeCheck,
    startHomeCheck,
    finishHomeCheck,
    abortHomeCheck,
    cancelHomeCheck,
  } = useHomePositionCheck({
    layout,
    worker,
    isWorkerReady,
    videoRef,
    engineRef,
    isMirrored,
    onShifted: (offsetU) =>
      showToast(t('trainer.homeCheck.shifted', { offset: offsetU.toFixed(1) }), 'warning', 6000),
  });

  useEffect(() => {
    if (mismatchReason) abortHomeCheck();
  }, [mismatchReason, abortHomeCheck]);

  const {
    practiceCategory,
    practiceCategoryLabels,
    practiceList,
    practiceTree,
    currentWordIndex,
    currentCharIndex,
    combo,
    flashError,
    handleSetPracticeCategory,
    handleKeyCode,
    resetProgress,
  } = usePracticeDrill();

  const keyboardUnitSize = useMemo(() => {
    const isTwoColumn = viewportWidth >= TWO_COLUMN_MIN_WIDTH;
    const appPadding = viewportWidth <= 700 ? 32 : isTwoColumn ? 64 : 48;
    // 2 カラムでは右カラム (待機中 340px + gap 32、録画中 300px + gap 24) が常にある。
    // 待機中に差し引かないと、キーボードが左カラムの基準幅より広く組まれて
    // flex-wrap で右カラムが下に落ちる (1098px の横向きタブレットで実際に起きた)。
    const sidePanelWidth = !isTwoColumn ? 0 : isRecording ? 332 : 372;
    // VirtualKeyboard は layout.width × unit の外側に padding 32 + border 2 を持ち、
    // ラッパー (.trainer-keyboard-wrapper) の padding 32 と .app-content の
    // スクロールバー溝 ~16 も列幅から引かれる。ここを小さく見積もると
    // キーボードが列からはみ出して横スクロールバーが出る。
    const keyboardChrome = 84;
    const availableWidth = Math.max(
      320,
      viewportWidth - appPadding - sidePanelWidth - keyboardChrome
    );
    const fitUnitSize = Math.floor(availableWidth / layout.width);
    const targetUnitSize = isRecording ? 56 : 42;
    // 最小サイズは可読性のための下限だが、列に収まる幅 (fit) を上回ってまでは
    // 効かせない。17U の分割配列 + 横向きタブレットでは 44 の下限が 782px の
    // キーボードを生み、695px の列からはみ出していた。
    const minimumUnitSize = Math.min(isRecording ? 44 : 32, fitUnitSize);

    // Cap by viewport height too: on short/tablet screens the camera preview,
    // word display and controls already take up most of the height, so the
    // keyboard shouldn't grow to the width-only target and force scrolling.
    const heightBudget = viewportHeight * (isRecording ? 0.42 : 0.3);
    const heightUnitSize = Math.floor(heightBudget / layout.height);

    return Math.max(minimumUnitSize, Math.min(targetUnitSize, fitUnitSize, heightUnitSize));
  }, [isRecording, layout.width, layout.height, viewportWidth, viewportHeight]);

  const handleKeyPress = useCallback((code: string, keystrokeIndex: number) => {
    setPressedKeyCode(code);
    setTimeout(() => {
      setPressedKeyCode(null);
    }, 150);

    if (engineRef.current && engineRef.current.isSessionActive) {
      finishHomeCheck();
      handleKeyCode(code);
      captureRealtimeFrame(keystrokeIndex);
      captureStill(keystrokeIndex);
    }
  }, [captureRealtimeFrame, captureStill, finishHomeCheck, handleKeyCode]);

  useEffect(() => {
    handleKeyPressRef.current = handleKeyPress;
  }, [handleKeyPress]);

  useEffect(() => {
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };

    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);
  
  useEffect(() => {
    if (homography) {
      engineRef.current = new TypingSession(
        layout,
        homography,
        calibrationCameraSize,
        calibrationQuality
      );
    }
  }, [homography, layout, calibrationCameraSize, calibrationQuality]);

  useEffect(() => subscribeKeyboardCapture(({ key, code, timestamp }) => {
    const session = engineRef.current;
    let keystrokeIndex = -1;

    if (session?.isSessionActive) {
      keystrokeIndex = session.recordKeystroke(
        key,
        code,
        timestamp - sessionStartRef.current
      );
    }

    handleKeyPressRef.current(code, keystrokeIndex);
  }, () => engineRef.current?.isSessionActive ?? false), []);

  // 60fps main thread Hand Tracker Loop is removed to guarantee zero-latency.
  // Video capture is downscaled through a canvas before MediaRecorder to keep long sessions lighter.

  const toggleRecording = async () => {
    if (!engineRef.current) return;
    
    if (isRecording) {
      const recordingDurationMs = performance.now() - sessionStartRef.current;
      // V − S (通常は負)。停止を待つ前に読んでおく。
      const videoOriginOffsetMs = videoOriginRef.current === null
        ? undefined
        : videoOriginRef.current - sessionStartRef.current;
      const activeMode = activeRecordingModeRef.current ?? analysisMode;
      activeRecordingModeRef.current = null;
      cancelHomeCheck();
      engineRef.current.stopSession();
      setIsRecording(false);
      
      if (activeMode === 'realtime') {
        if (onSessionComplete) {
          const finalJson = engineRef.current.exportSession();
          onSessionComplete(JSON.parse(finalJson));
        }
        return;
      }
      
      // 静止画の撮りかけを待つ間に次の録画が始まっても混ざらないよう、先に読む。
      const keystrokes = engineRef.current.getRawKeystrokes();
      const cameraSize = recordingCameraSizeRef.current ?? calibrationCameraSize;

      const [blob, stills] = await Promise.all([stopOfflineRecording(), stopStills()]);
      onSessionComplete?.({
        blob,
        recordingDurationMs,
        videoOriginOffsetMs,
        keystrokes,
        homography: homography!,
        calibrationCameraSize: cameraSize,
        calibrationQuality,
        isMirrored,
        stills
      });
      
    } else {
      // state が古い可能性があるので、開始直前の video を読み直す。
      const video = videoRef.current;
      const currentSize = video ? { width: video.videoWidth, height: video.videoHeight } : null;
      const block = findStartBlock(
        calibratedCamera,
        { size: currentSize, source: cameraSource },
        analysisMode
      );
      if (block) {
        const message =
          block === 'no-frame'
            ? t('trainer.recordingUnavailable.noStream')
            : formatCameraMismatch(
                {
                  reason: block,
                  calibratedSize: calibrationCameraSize,
                  currentSize,
                  calibratedSource: calibrationCameraSource,
                },
                t
              );
        showToast(message, 'error', 5000);
        return;
      }

      setRealtimeFeedback(null);

      if (analysisMode === 'offline') {
        if (isStartingRecordingRef.current) return;
        isStartingRecordingRef.current = true;
        setIsStartingRecording(true);
        try {
          await startOfflineSession({
            capability: recordingCapability,
            startRecording: () =>
              startOfflineRecording((err) => {
                if (!isMountedRef.current) return;
                activeRecordingModeRef.current = null;
                disposeStills();
                cancelHomeCheck();
                engineRef.current?.stopSession();
                setIsRecording(false);
                showToast(
                  t('trainer.recordingFailed', { reason: err.message }),
                  'error',
                  5000
                );
              }),
            cleanupRecording: stopRecordingCapture,
            startTypingSession: () => {
              if (!isMountedRef.current) return;
              activeRecordingModeRef.current = 'offline';
              sessionStartRef.current = performance.now();
              engineRef.current!.startSession();
              // 録画キャンバスは直前にサイズが決まっている。静止画も動画と同じ寸法にする。
              const recordingCanvas = recordingCanvasRef.current;
              if (recordingCanvas) {
                startStills(
                  { width: recordingCanvas.width, height: recordingCanvas.height },
                  sessionStartRef.current
                );
              }
              setIsRecording(true);
              resetProgress();
              startHomeCheck();
            },
            formatUnavailableReason: (reason) => t(getRecordingUnavailableTranslationKey(reason)),
            formatStartError: (rawReason) => t('trainer.recordingStartFailed', { reason: rawReason }),
            onError: (message) => {
              if (isMountedRef.current) {
                showToast(message, 'error', 5000);
              }
            },
          });
        } finally {
          isStartingRecordingRef.current = false;
          if (isMountedRef.current) {
            setIsStartingRecording(false);
          }
        }
        return;
      }

      activeRecordingModeRef.current = 'realtime';
      sessionStartRef.current = performance.now();
      engineRef.current.startSession();
      setIsRecording(true);
      resetProgress();
      startHomeCheck();
    }
  };

  return (
    <div className={`trainer-layout${isRecording ? ' is-recording' : ''}`}>

      {/* Left Column: Camera Video & Virtual Keyboard */}
      <div className="trainer-left-column">
        <div className="camera-preview-container trainer-camera-preview">
          {webcamError && <div className="error-message">{webcamError}</div>}
          {/* 内向きカメラは鏡像、スマホ背面カメラはミラー不要 */}
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="trainer-camera-video"
            style={{ transform: isMirrored ? 'scaleX(-1)' : 'none' }}
          />
          <canvas ref={recordingCanvasRef} className="trainer-recording-canvas" />
        </div>

        {isRecording && (
          <PracticeWordDisplay
            entry={practiceList[currentWordIndex]}
            currentCharIndex={currentCharIndex}
            flashError={flashError}
            realtimeFeedback={realtimeFeedback}
          />
        )}

        <div className="trainer-keyboard-wrapper">
           <VirtualKeyboard
            layout={layout}
            unitSize={keyboardUnitSize}
            gap={5}
            pointers={[]}
            activeKeyCode={pressedKeyCode}
          />
        </div>
      </div>

      {/* Right Column: Controls & Plant Tree */}
      <div className="trainer-right-column">
        <TrainerControls
          hasCalibration={!!homography}
          isRecording={isRecording}
          isStartingRecording={isStartingRecording}
          cameraSource={cameraSource}
          remoteStatus={remoteStatus}
          offer={offer}
          onCameraSourceChange={setCameraSource}
          onSubmitAnswer={submitAnswer}
          onRestartRemote={restartRemote}
          practiceCategory={practiceCategory}
          practiceCategoryLabels={practiceCategoryLabels}
          onPracticeCategoryChange={handleSetPracticeCategory}
          analysisMode={analysisMode}
          onAnalysisModeChange={handleSetAnalysisMode}
          isWorkerReady={isWorkerReady}
          workerError={workerError}
          delegate={delegate}
          onRetryWorker={restartWorker}
          recordingCapability={recordingCapability}
          onToggleRecording={toggleRecording}
          cameraMismatch={cameraMismatch}
          homeCheck={homeCheck}
          onRecalibrate={onRecalibrate}
        />

        <GrowthTreeCanvas
          tree={practiceTree}
          combo={combo}
          width={276}
          height={300}
          caption={t('trainer.treeCaption')}
        />
      </div>
      <ToastContainer toasts={toasts} />
    </div>
  );
};
