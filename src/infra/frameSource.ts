/** 解析にフレームを供給する側 (録画動画 / 打鍵ごとの静止画) が共通で守る契約。 */
import type { CropRect } from '../domain/frameCrop';

/**
 * 1 フレームから切り出す領域。rect が無ければフレーム全体。
 * 呼び出し側は id で「どの領域の ImageBitmap か」を受け取る。
 */
export interface CaptureRegion {
  id: string;
  rect?: CropRect;
  /** 補助の画像。取得に失敗してもこの領域を飛ばすだけで、エラーにしない。 */
  optional?: boolean;
}

/**
 * 提示されたフレームをどう扱うか。
 * - capture: 指定した領域ごとに ImageBitmap 化して onFrame へ渡す
 * - skip:    何もしない (推論対象ではない)
 * - wait:    推論したいがキューが埋まっている。フレームを捨てずに止め、
 *            resume() が呼ばれたら同じフレームを評価し直す
 */
export type FrameDecision =
  | 'skip'
  | 'wait'
  | { action: 'capture'; regions: CaptureRegion[] };

export interface FrameSourceCallbacks {
  /** フレームの時刻 (ms) を受け取り、扱いを返す。時計は映像源ごと (動画時刻 / セッション時刻)。 */
  decideFrame: (timestampMs: number) => FrameDecision;
  onFrame: (bitmap: ImageBitmap, timestampMs: number, regionId: string) => void;
  /** 最初の decideFrame より前に 1 回。duration は動画だけが渡す。 */
  onLoaded: (width: number, height: number, duration?: number) => void;
  onEnded: () => void;
  onError: (error: unknown) => void;
}

export interface FrameSource {
  start: () => void;
  cancel: () => void;
  /** 'wait' で止めた供給を再開する。止まっていなければ何もしない。 */
  resume: () => void;
}
