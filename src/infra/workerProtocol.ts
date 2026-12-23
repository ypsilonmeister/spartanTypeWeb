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
 * 推論オプションの切替。オフライン解析は「期待する手」だけを切り出して numHands: 1 で
 * 推論し、終わったら realtime feedback 用に 2 へ戻す (ワーカーは両者で共有)。
 */
export interface SetOptionsRequest {
  type: 'SET_OPTIONS';
  numHands: number;
}

export type WorkerRequest = InitRequest | DetectRequest | SetOptionsRequest;

/**
 * 計測用のワーカー側実測値。isAnalysisProfilingEnabled のときに付与される。
 */
export interface DetectProfile {
  /** landmarker.detectForVideo() 単体の所要時間 (ms)。 */
  detectMs: number;
  /** 実際に初期化できた MediaPipe デリゲート。 */
  delegate: HandLandmarkerDelegate;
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
  ok: boolean;
  error?: string;
}

export type WorkerResponse =
  | InitSuccess
  | InitError
  | DetectResult
  | DetectError
  | SetOptionsResult;
