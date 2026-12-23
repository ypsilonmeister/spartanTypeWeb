import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { computeCalibrationHomography } from '../domain/calibrationHomography';
import {
  applyCalibrationHomography,
  landmarkToScreen,
  pickOuterHands,
} from '../domain/handGeometry';
import {
  COUNTDOWN_SECONDS,
  MAX_SAMPLING_MS,
  MAX_SPREAD_U,
  SAMPLING_MS,
  estimatePxPerU,
  evaluateSampling,
  summarizeSamples,
} from '../domain/calibrationCapture';
import type { CaptureSample } from '../domain/calibrationCapture';
import { dragToCanvas, findGrabbedPoint, grabRadiusFor } from '../domain/calibrationDrag';
import { assessCalibration } from '../domain/calibrationQuality';
import {
  FINGERTIP_LANDMARK,
  HOME_ANCHORS,
  anchorId,
  buildStepAnchors,
  resolveAnchors,
} from '../utils/calibrationAnchors';
import type { ResolvedAnchor } from '../utils/calibrationAnchors';
import type { CalibrationCameraSize, CalibrationHomography } from '../types/calibration';
import type { CalibrationPhase, CapturedPoint, CaptureStatus } from '../types/calibrationFlow';
import type { Point } from '../types/geometry';
import type { KeyboardLayout } from '../types/kle';

type RawHand = { landmarks: { x: number; y: number }[] };

interface UseCalibrationCaptureOptions {
  activeLayout: KeyboardLayout;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  isMirrored: boolean;
  showToast: (message: string, type?: 'success' | 'error' | 'warning') => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

/** 進行中のキャプチャ。フレームごとの値は再レンダーを避けて ref に積む。 */
interface ActiveCapture {
  anchors: ResolvedAnchor[];
  isHome: boolean;
  cornerStep: number;
  canvasWidth: number;
  canvasHeight: number;
  samples: CaptureSample[];
  sampling: boolean;
  minElapsed: boolean;
  timers: ReturnType<typeof setTimeout>[];
}

/** 進行中のドラッグ。 */
interface ActiveDrag {
  pointerId: number;
  index: number;
  /** つかんだ位置から点までのずれ (CSS px)。 */
  offset: Point;
  start: Point;
  moved: boolean;
}

export function useCalibrationCapture({
  activeLayout,
  canvasRef,
  isMirrored,
  showToast,
  t,
}: UseCalibrationCaptureOptions) {
  const [phase, setPhase] = useState<CalibrationPhase>('select');
  const [cornerStep, setCornerStep] = useState(0);
  const [captured, setCaptured] = useState<CapturedPoint[]>([]);
  const [isRecapture, setIsRecapture] = useState(false);
  const [captureStatus, setCaptureStatus] = useState<CaptureStatus>({ stage: 'idle' });
  const [draggedPointIndex, setDraggedPointIndex] = useState<number | null>(null);
  // 点を取り込んだ画素座標系。保存するサイズは完了時点の canvas ではなくこちら。
  const [captureSize, setCaptureSize] = useState<CalibrationCameraSize | null>(null);
  const dragRef = useRef<ActiveDrag | null>(null);
  const activeRef = useRef<ActiveCapture | null>(null);

  const homeAnchors = useMemo(() => resolveAnchors(activeLayout, HOME_ANCHORS), [activeLayout]);
  const cornerAnchors = useMemo(() => buildStepAnchors(activeLayout), [activeLayout]);

  const computedHomography = useMemo<CalibrationHomography | null>(() => {
    if (phase !== 'complete') return null;

    try {
      return computeCalibrationHomography(captured, !!activeLayout.isSplit);
    } catch (e) {
      console.error('Failed to compute homography', e);
      return null;
    }
  }, [captured, phase, activeLayout.isSplit]);

  const assessment = useMemo(
    () => (computedHomography ? assessCalibration(computedHomography, captured) : null),
    [computedHomography, captured]
  );

  const cancelCapture = useCallback(() => {
    activeRef.current?.timers.forEach(clearTimeout);
    activeRef.current = null;
    setCaptureStatus({ stage: 'idle' });
  }, []);

  // ミラー切替 (PC ⇔ スマホカメラ) で座標系が混ざらないようにする。アンマウント時も兼ねる。
  useEffect(() => () => cancelCapture(), [isMirrored, cancelCapture]);

  const canvasChanged = useCallback(
    (active: ActiveCapture) => {
      const canvas = canvasRef.current;
      return !canvas || canvas.width !== active.canvasWidth || canvas.height !== active.canvasHeight;
    },
    [canvasRef]
  );

  /** 取り込んだ点とステップを捨てて、指定のフェーズから始め直す。 */
  const resetCapture = useCallback((nextPhase: CalibrationPhase) => {
    setCaptured([]);
    setCaptureSize(null);
    setCornerStep(0);
    setIsRecapture(false);
    dragRef.current = null;
    setDraggedPointIndex(null);
    setPhase(nextPhase);
  }, []);

  /** canvas の画素サイズが、点を取り込んだときから変わったか。 */
  const sizeDiffersFromCapture = useCallback(
    (canvas: HTMLCanvasElement) =>
      captureSize !== null &&
      (canvas.width !== captureSize.width || canvas.height !== captureSize.height),
    [captureSize]
  );

  const fingerName = useCallback(
    (anchor: ResolvedAnchor) =>
      t('calibration.fingerOfHand', {
        hand: t(anchor.hand === 'Left' ? 'calibration.handLeft' : 'calibration.handRight'),
        finger: t(`calibration.finger.${anchor.finger}`),
        display: anchor.display,
      }),
    [t]
  );

  /** サンプルが条件を満たせば取り込む。不安定・検出不足ならそのステップに留まる。 */
  const settleCapture = useCallback(
    (active: ActiveCapture, elapsedMs: number) => {
      if (activeRef.current !== active) return;
      if (canvasChanged(active)) {
        cancelCapture();
        return;
      }
      const decision = evaluateSampling(active.samples, active.anchors.length, elapsedMs);
      if (decision.type === 'continue') return;
      cancelCapture();

      if (decision.type === 'too-few') {
        showToast(t('calibration.tooFewFramesToast'), 'warning');
        return;
      }
      if (decision.type === 'missing') {
        const missing = decision.anchorIndices.map((i) => active.anchors[i].display).join(' / ');
        const hint =
          active.anchors.length > 2
            ? t('calibration.hintBothHands')
            : t('calibration.hintOneHand', {
                hand: t(active.anchors[0]?.hand === 'Left' ? 'calibration.handLeft' : 'calibration.handRight'),
              });
        showToast(t('calibration.missingFingersToast', { missing, hint }), 'warning');
        return;
      }

      const summaries = active.anchors.map((anchor, i) => ({
        anchor,
        ...summarizeSamples(decision.validSamples.map((s) => s[i])),
      }));
      const pxPerU = estimatePxPerU(
        active.isHome
          ? summaries
          : captured.filter((c) => homeAnchors.some((h) => anchorId(h) === anchorId(c.anchor)))
      );
      const points: CapturedPoint[] = summaries.map(({ anchor, camera, spreadPx }) => ({
        anchor,
        camera,
        // 1U を推定できない配置は後段の解が失敗するので、ここでは判定しない。
        spreadU: pxPerU ? spreadPx / pxPerU : 0,
        sampleCount: decision.validSamples.length,
      }));

      const unstable = points.filter((p) => p.spreadU > MAX_SPREAD_U);
      if (unstable.length > 0) {
        showToast(
          t('calibration.unstableToast', {
            fingers: unstable.map((p) => fingerName(p.anchor)).join(' / '),
          }),
          'warning'
        );
        return;
      }

      // 同じアンカーは置き換える (再取得で点が増えないように)。
      const replaced = new Map(points.map((p) => [anchorId(p.anchor), p]));
      const merge = (prev: CapturedPoint[]) => {
        const next = prev.map((p) => replaced.get(anchorId(p.anchor)) ?? p);
        const known = new Set(prev.map((p) => anchorId(p.anchor)));
        return [...next, ...points.filter((p) => !known.has(anchorId(p.anchor)))];
      };

      if (isRecapture) {
        setCaptured(merge);
        setIsRecapture(false);
        setPhase('complete');
      } else if (active.isHome) {
        setCaptured(points);
        setCaptureSize({ width: active.canvasWidth, height: active.canvasHeight });
        setCornerStep(0);
        setPhase('corners');
      } else {
        setCaptured(merge);
        if (active.cornerStep + 1 >= cornerAnchors.length) {
          setPhase('complete');
        } else {
          setCornerStep(active.cornerStep + 1);
        }
      }
    },
    [
      canvasChanged,
      cancelCapture,
      captured,
      cornerAnchors,
      fingerName,
      homeAnchors,
      isRecapture,
      showToast,
      t,
    ]
  );

  // タイマーから常に最新の state を参照する。
  const settleRef = useRef(settleCapture);
  useEffect(() => {
    settleRef.current = settleCapture;
  }, [settleCapture]);

  /** 3 秒のカウントダウン後にサンプリングを始める。進行中の再トリガーは無視する。 */
  const startCapture = useCallback(
    (anchors: ResolvedAnchor[], isHome: boolean, step: number) => {
      const canvas = canvasRef.current;
      if (!canvas || anchors.length === 0) return;
      // 画素の尺度が違う点は 1 つのホモグラフィに混ぜられないので、最初からやり直す。
      if (sizeDiffersFromCapture(canvas)) {
        cancelCapture();
        showToast(t('calibration.sizeChangedToast'), 'warning');
        resetCapture('home');
        return;
      }
      if (activeRef.current) return;
      const active: ActiveCapture = {
        anchors,
        isHome,
        cornerStep: step,
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        samples: [],
        sampling: false,
        minElapsed: false,
        timers: [],
      };
      activeRef.current = active;

      const later = (ms: number, fn: () => void) => active.timers.push(setTimeout(fn, ms));
      setCaptureStatus({ stage: 'countdown', secondsLeft: COUNTDOWN_SECONDS });
      for (let s = 1; s < COUNTDOWN_SECONDS; s++) {
        later(s * 1000, () =>
          setCaptureStatus({ stage: 'countdown', secondsLeft: COUNTDOWN_SECONDS - s })
        );
      }
      later(COUNTDOWN_SECONDS * 1000, () => {
        active.sampling = true;
        setCaptureStatus({ stage: 'sampling' });
        later(SAMPLING_MS, () => {
          active.minElapsed = true;
          settleRef.current(active, SAMPLING_MS);
        });
        later(MAX_SAMPLING_MS, () => settleRef.current(active, MAX_SAMPLING_MS));
      });
    },
    [canvasRef, sizeDiffersFromCapture, cancelCapture, resetCapture, showToast, t]
  );

  const onHandsFrame = useCallback(
    (hands: RawHand[]) => {
      const active = activeRef.current;
      if (!active) return;
      if (canvasChanged(active)) {
        cancelCapture();
        return;
      }
      if (!active.sampling) return;

      const { canvasWidth, canvasHeight } = active;
      const sides = pickOuterHands(hands, canvasWidth, isMirrored);
      active.samples.push(
        active.anchors.map((anchor) => {
          const hand = anchor.hand === 'Left' ? sides.Left : sides.Right;
          const tip = hand?.landmarks[FINGERTIP_LANDMARK[anchor.finger]];
          return tip ? landmarkToScreen(tip, canvasWidth, canvasHeight, isMirrored) : null;
        })
      );
      if (active.minElapsed) settleRef.current(active, SAMPLING_MS);
    },
    [canvasChanged, cancelCapture, isMirrored]
  );

  const handleCaptureHome = useCallback(() => {
    startCapture(homeAnchors, true, 0);
  }, [startCapture, homeAnchors]);

  const handleCaptureCorner = useCallback(() => {
    const anchor = cornerAnchors[cornerStep];
    if (anchor) startCapture([anchor], false, cornerStep);
  }, [startCapture, cornerStep, cornerAnchors]);

  const endDrag = useCallback(() => {
    dragRef.current = null;
    setDraggedPointIndex(null);
  }, []);

  /** 残差が最大のキーを含むステップをやり直す (ホームのキーなら 8 指すべて)。 */
  const handleRecapture = useCallback(() => {
    if (!assessment) return;
    endDrag();
    const id = anchorId(assessment.worst.anchor);
    const index = cornerAnchors.findIndex((a) => anchorId(a) === id);
    setIsRecapture(true);
    if (index >= 0) {
      setCornerStep(index);
      setPhase('corners');
    } else {
      setPhase('home');
    }
  }, [assessment, cornerAnchors, endDrag]);

  const handleReset = useCallback(() => {
    cancelCapture();
    resetCapture('select');
  }, [cancelCapture, resetCapture]);

  const beginCalibration = useCallback(() => {
    cancelCapture();
    resetCapture('home');
  }, [cancelCapture, resetCapture]);

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (phase !== 'complete' || e.button !== 0 || dragRef.current) return;
      const canvas = canvasRef.current;
      if (!canvas || sizeDiffersFromCapture(canvas)) return;
      const pointer = { x: e.clientX, y: e.clientY };
      const grabbed = findGrabbedPoint(
        captured.map((cap) => cap.camera),
        pointer,
        canvas.getBoundingClientRect(),
        canvas,
        grabRadiusFor(e.pointerType)
      );
      if (!grabbed) return;
      canvas.setPointerCapture(e.pointerId);
      dragRef.current = { pointerId: e.pointerId, ...grabbed, start: pointer, moved: false };
      setDraggedPointIndex(grabbed.index);
    },
    [canvasRef, phase, captured, sizeDiffersFromCapture]
  );

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      const canvas = canvasRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !canvas) return;
      if (sizeDiffersFromCapture(canvas)) return;
      // 筆圧の変化などで位置が同じ move が来ても、手動調整扱いにしない。
      if (!drag.moved && e.clientX === drag.start.x && e.clientY === drag.start.y) return;
      const camera = dragToCanvas(
        { x: e.clientX, y: e.clientY },
        drag.offset,
        canvas.getBoundingClientRect(),
        canvas
      );
      if (!camera) return;
      drag.moved = true;
      setCaptured((prev) =>
        prev.map((cap, i) => (i === drag.index ? { ...cap, camera, adjusted: true } : cap))
      );
    },
    [canvasRef, sizeDiffersFromCapture]
  );

  /** pointerup / pointercancel / lostpointercapture 共通。何度呼んでもよい。 */
  const handleCanvasPointerEnd = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (dragRef.current?.pointerId === e.pointerId) endDrag();
    },
    [endDrag]
  );

  const highlightKeyIndices = useMemo<number[]>(() => {
    const anchors =
      phase === 'home'
        ? homeAnchors
        : phase === 'corners'
          ? cornerAnchors[cornerStep]
            ? [cornerAnchors[cornerStep]]
            : []
          : [];
    const indices: number[] = [];
    for (const { target } of anchors) {
      if (!target) continue;
      const idx = activeLayout.keys.findIndex(
        (k) => Math.abs(k.x + k.w / 2 - target.x) < 1e-6 && Math.abs(k.y + k.h / 2 - target.y) < 1e-6
      );
      if (idx >= 0) indices.push(idx);
    }
    return indices;
  }, [phase, cornerStep, homeAnchors, cornerAnchors, activeLayout]);

  const homePointers = useMemo<Point[]>(() => {
    if (phase !== 'complete' || !computedHomography) return [];
    try {
      return captured.map((cap) =>
        applyCalibrationHomography(computedHomography, cap.camera, cap.anchor.hand)
      );
    } catch (e) {
      console.error('Failed to map home pointers', e);
      return [];
    }
  }, [phase, computedHomography, captured]);

  const currentCorner = cornerAnchors[cornerStep];
  const cornerInstruction = currentCorner
    ? t('calibration.cornerInstruction', {
        hand: currentCorner.hand === 'Left' ? t('calibration.handLeft') : t('calibration.handRight'),
        display: currentCorner.display,
        finger: t(`calibration.finger.${currentCorner.finger}`),
      })
    : '';

  return {
    phase,
    cornerStep,
    cornerAnchors,
    captured,
    captureSize,
    draggedPointIndex,
    computedHomography,
    assessment,
    captureStatus,
    highlightKeyIndices,
    homePointers,
    currentCorner,
    cornerInstruction,
    beginCalibration,
    handleCaptureHome,
    handleCaptureCorner,
    handleRecapture,
    onHandsFrame,
    handleReset,
    handleCanvasPointerDown,
    handleCanvasPointerMove,
    handleCanvasPointerEnd,
  };
}
