import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { HandLandmarkerDelegate } from './createHandLandmarker';

const HOME_CHECK_PREFIX = 'home-check:';
// リセットしないので、run や再マウントをまたいでも要求ごとに一意になる。
let homeCheckSequence = 0;

export function createHomeCheckRequestId(): string {
  return `${HOME_CHECK_PREFIX}${++homeCheckSequence}`;
}

export function isHomeCheckRequestId(requestId: string | undefined): boolean {
  return !!requestId?.startsWith(HOME_CHECK_PREFIX);
}

const REALTIME_PREFIX = 'realtime:';
// 打鍵番号はセッションごとに 0 に戻るので、番号だけでは応答を対応付けられない。
let realtimeSequence = 0;

export function createRealtimeRequestId(): string {
  return `${REALTIME_PREFIX}${++realtimeSequence}`;
}

export function isRealtimeRequestId(requestId: string | undefined): boolean {
  return !!requestId?.startsWith(REALTIME_PREFIX);
}

// home-check と同じく、リセットしないので run や再マウントをまたいでも一意になる。
let setOptionsSequence = 0;

export function createSetOptionsRequestId(): string {
  return `set-options:${++setOptionsSequence}`;
}

export type HandRunningMode = 'IMAGE' | 'VIDEO';

export interface InitRequest {
  type: 'INIT';
}

export interface DetectRequest {
  type: 'DETECT';
  image: ImageBitmap;
  timestamp: number;
  keystrokeIndex?: number;
  requestId?: string;
}

/**
 * 推論オプションの切替。オフライン解析は「期待する手」だけを切り出して numHands: 1 の
 * IMAGE モードで推論し、終わったら realtime feedback 用に 2 と VIDEO へ戻す
 * (ワーカーは両者で共有)。応答は requestId で対応付ける。
 */
export interface SetOptionsRequest {
  type: 'SET_OPTIONS';
  numHands: number;
  runningMode: HandRunningMode;
  requestId: string;
}

export type WorkerRequest = InitRequest | DetectRequest | SetOptionsRequest;

/**
 * 計測用のワーカー側実測値。isAnalysisProfilingEnabled のときに付与される。
 */
export interface DetectProfile {
  /** landmarker.detect() / detectForVideo() 単体の所要時間 (ms)。 */
  detectMs: number;
  /** 実際に初期化できた MediaPipe デリゲート。 */
  delegate: HandLandmarkerDelegate;
  /** 実際に推論に使ったモード。 */
  runningMode: HandRunningMode;
}

export interface InitSuccess {
  type: 'INIT_SUCCESS';
  delegate: HandLandmarkerDelegate;
}

export interface InitError {
  type: 'INIT_ERROR';
  error: string;
}

export interface DetectResult {
  type: 'DETECT_RESULT';
  results: HandLandmarkerResult;
  timestamp: number;
  keystrokeIndex?: number;
  requestId?: string;
  profile?: DetectProfile;
}

export interface DetectError {
  type: 'DETECT_ERROR';
  error: string;
  timestamp?: number;
  keystrokeIndex?: number;
  requestId?: string;
}

export interface SetOptionsResult {
  type: 'SET_OPTIONS_RESULT';
  numHands: number;
  runningMode: HandRunningMode;
  requestId: string;
  ok: boolean;
  error?: string;
}

export type WorkerResponse =
  | InitSuccess
  | InitError
  | DetectResult
  | DetectError
  | SetOptionsResult;
