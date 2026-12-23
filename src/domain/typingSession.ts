import type { Point } from '../types/geometry';
import type { KeyboardLayout } from '../types/kle';
import {
  landmarkToScreen,
  assignHandSidesByCameraX,
  applyCalibrationHomography,
  matchHandsToPress,
} from './handGeometry';
import { analyzeKeystrokeAgainstTips } from './fingerAnalysis';
import { SESSION_SCHEMA_VERSION } from './sessionFile';
import type {
  CalibrationCameraSize,
  CalibrationHomography,
  CalibrationQuality,
} from '../types/calibration';
import type {
  HandData,
  HandSide,
  FrameLog,
  KeystrokeLog,
  SessionData,
} from '../types/session';

const FINGERS = [
  { index: 4, name: 'Thumb' },
  { index: 8, name: 'Index' },
  { index: 12, name: 'Middle' },
  { index: 16, name: 'Ring' },
  { index: 20, name: 'Pinky' }
];

/** 打鍵の約 100ms 前のフレーム。押下フレームの手と一緒に渡す。 */
export interface ApproachRecord {
  keystrokeIndex: number;
  hands: HandData[];
  timestamp: number;
  pressHands: HandData[];
  pressTimestamp: number;
  canvasWidth: number;
  canvasHeight: number;
  mirror?: boolean;
}

export class TypingSession {
  private frames: FrameLog[] = [];
  // frames とは別に持つ。混ぜると findNearestFrame が押下フレームとして選びうる。
  private approaches = new Map<number, { tips: Record<string, Point>; pressTimestamp: number }>();
  private keystrokes: KeystrokeLog[] = [];
  private isRecording = false;
  private sortedFramesCache: FrameLog[] | null = null;
  private layout: KeyboardLayout;
  private homography: CalibrationHomography;
  private calibrationCameraSize?: CalibrationCameraSize;
  private calibrationQuality?: CalibrationQuality;

  constructor(
    layout: KeyboardLayout,
    homography: CalibrationHomography,
    calibrationCameraSize?: CalibrationCameraSize,
    calibrationQuality?: CalibrationQuality
  ) {
    this.layout = layout;
    this.homography = homography;
    this.calibrationCameraSize = calibrationCameraSize;
    this.calibrationQuality = calibrationQuality;
  }

  public get isSessionActive() {
    return this.isRecording;
  }

  public startSession() {
    this.frames = [];
    this.keystrokes = [];
    this.approaches.clear();
    this.sortedFramesCache = null;
    this.isRecording = true;
  }

  public stopSession() {
    this.isRecording = false;
  }

  public recordKeystroke(key: string, code: string, timestamp: number): number {
    if (!this.isRecording) return -1;

    const keystrokeIndex = this.keystrokes.length;
    this.keystrokes.push({ timestamp, key, code });
    return keystrokeIndex;
  }

  public getRawKeystrokes(): KeystrokeLog[] {
    return this.keystrokes;
  }

  public getKeystrokeByIndex(index: number): KeystrokeLog | null {
    return this.keystrokes[index] ?? null;
  }

  public getFrames(): FrameLog[] {
    return this.frames;
  }

  public loadKeystrokes(keystrokes: KeystrokeLog[]) {
    this.keystrokes = keystrokes;
  }

  public exportSession(): string {
    // 打鍵番号つきのフレームがあるセッションは番号だけで対応付ける。時刻で引くと、
    // 間引かれた打鍵が隣の打鍵のフレームで判定されてしまう。
    const taggedFrames = new Map<number, FrameLog>();
    for (const frame of this.frames) {
      if (frame.keystrokeIndex !== undefined) taggedFrames.set(frame.keystrokeIndex, frame);
    }

    const enrichedKeystrokes = this.keystrokes.map((ks, index) => {
      const frame = taggedFrames.size > 0
        ? taggedFrames.get(index)
        : this.findNearestFrame(ks.timestamp);

      if (!frame) {
        return { ...ks, isCorrectFinger: undefined };
      }

      // 判定に使うフレームが接近量を取ったときの押下フレームと違えば、手の対応が崩れる。
      const approach = this.approaches.get(index);
      const analysis = analyzeKeystrokeAgainstTips(this.layout, ks.code, frame.mappedTips, {
        residualU: this.calibrationQuality?.rmsResidualU,
        approachTips: approach?.pressTimestamp === frame.timestamp ? approach.tips : undefined,
      });
      if (!analysis) {
        return { ...ks, isCorrectFinger: undefined };
      }

      return { ...ks, ...analysis };
    });

    const data: SessionData = {
      schemaVersion: SESSION_SCHEMA_VERSION,
      layout: this.layout,
      homography: this.homography,
      calibrationCameraSize: this.calibrationCameraSize,
      calibrationQuality: this.calibrationQuality,
      frames: this.frames,
      keystrokes: enrichedKeystrokes,
    };
    return JSON.stringify(data, null, 2);
  }

  public analyzeKeystrokeRealtime(
    keystroke: KeystrokeLog,
    frame: FrameLog
  ) {
    return analyzeKeystrokeAgainstTips(this.layout, keystroke.code, frame.mappedTips, {
      residualU: this.calibrationQuality?.rmsResidualU,
    });
  }

  /** 1 打鍵につき 1 回だけ呼ぶ。押下フレーム以降の時刻のものは使わない。 */
  public recordApproach(record: ApproachRecord): void {
    const { keystrokeIndex, hands, pressHands, canvasWidth, canvasHeight, mirror = true } = record;
    if (this.approaches.has(keystrokeIndex)) {
      throw new Error(`Approach already recorded for keystroke ${keystrokeIndex}`);
    }
    const sides = matchHandsToPress(hands, pressHands, canvasWidth, canvasHeight, mirror);
    const { mappedTips } = this.mapHandsToTips(hands, canvasWidth, canvasHeight, mirror, sides);
    this.approaches.set(keystrokeIndex, {
      tips: record.timestamp < record.pressTimestamp ? mappedTips : {},
      pressTimestamp: record.pressTimestamp,
    });
  }

  /**
   * 手のランドマークをレイアウト座標の指先へ写す (記録はしない)。
   * processFrame の座標変換部分。オフライン解析が「このフレームで期待する手が
   * キーに届いているか」を記録前に判定するために分離してある。
   */
  public mapHandsToTips(
    hands: HandData[],
    canvasWidth: number,
    canvasHeight: number,
    mirror = true,
    /** 左右の指定。指定したときは、含まれない手を捨てる。 */
    sides?: ReadonlyMap<HandData, HandSide>
  ): { mappedTips: Record<string, Point>; uiPointers: Point[] } {
    const mappedTips: Record<string, Point> = {};
    const uiPointers: Point[] = [];
    const transformWidth = this.calibrationCameraSize?.width || canvasWidth;
    const transformHeight = this.calibrationCameraSize?.height || canvasHeight;

    if (hands && hands.length > 0) {
      const assignedSides = sides ?? assignHandSidesByCameraX(hands, canvasWidth, mirror);

      for (const hand of hands) {
        if (sides && !sides.has(hand)) continue;
        const side = assignedSides.get(hand) ?? hand.handedness;

        const indexTip = hand.landmarks[8];
        if (indexTip) {
          const screenPt = landmarkToScreen(indexTip, transformWidth, transformHeight, mirror);
          uiPointers.push(applyCalibrationHomography(this.homography, screenPt, side));
        }

        for (const finger of FINGERS) {
          const tip = hand.landmarks[finger.index];
          if (tip) {
            const pt = landmarkToScreen(tip, transformWidth, transformHeight, mirror);
            mappedTips[`${side}${finger.name}`] = applyCalibrationHomography(this.homography, pt, side);
          }
        }
      }
    }

    return { mappedTips, uiPointers };
  }

  public processFrame(
    hands: HandData[],
    timestamp: number,
    canvasWidth: number,
    canvasHeight: number,
    mirror = true,
    keystrokeIndex?: number
  ): Point[] {
    const { mappedTips, uiPointers } = this.mapHandsToTips(hands, canvasWidth, canvasHeight, mirror);

    if (this.isRecording) {
      this.frames.push(
        keystrokeIndex === undefined
          ? { timestamp, mappedTips }
          : { timestamp, mappedTips, keystrokeIndex }
      );
      this.sortedFramesCache = null;
    }

    return uiPointers;
  }

  private getSortedFrames(): FrameLog[] {
    if (!this.sortedFramesCache) {
      this.sortedFramesCache = [...this.frames].sort((a, b) => a.timestamp - b.timestamp);
    }
    return this.sortedFramesCache;
  }

  private findNearestFrame(timestamp: number, maxDiffMs = 500): FrameLog | null {
    const frames = this.getSortedFrames();
    if (frames.length === 0) return null;

    let lo = 0;
    let hi = frames.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid].timestamp < timestamp) lo = mid + 1;
      else hi = mid;
    }

    let nearestFrame: FrameLog | null = null;
    let minTimeDiff = Infinity;
    for (const idx of [lo - 1, lo]) {
      if (idx < 0 || idx >= frames.length) continue;
      const diff = Math.abs(frames[idx].timestamp - timestamp);
      if (diff < minTimeDiff) {
        minTimeDiff = diff;
        nearestFrame = frames[idx];
      }
    }
    return nearestFrame !== null && minTimeDiff <= maxDiffMs ? nearestFrame : null;
  }
}
