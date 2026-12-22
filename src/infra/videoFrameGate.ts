/**
 * ライブ映像に新しいフレームが提示されたかを調べる。
 * video.currentTime は同じ画像のままでも進むので、判定には使わない。
 */
export interface VideoFrameGate {
  /** 前回の呼び出し以降に新しいフレームがあれば true。 */
  takeNewFrame: () => boolean;
  dispose: () => void;
}

export function createVideoFrameGate(video: HTMLVideoElement): VideoFrameGate {
  if (typeof video.requestVideoFrameCallback === 'function') {
    let hasNewFrame = false;
    let handle = 0;
    const onFrame = () => {
      hasNewFrame = true;
      handle = video.requestVideoFrameCallback(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return {
      takeNewFrame: () => {
        const result = hasNewFrame;
        hasNewFrame = false;
        return result;
      },
      dispose: () => video.cancelVideoFrameCallback(handle),
    };
  }

  // 非対応ブラウザでは表示されたフレーム数の増加を見る。totalVideoFrames は破棄分も含むので引く。
  let lastDisplayed = 0;
  return {
    takeNewFrame: () => {
      const quality = video.getVideoPlaybackQuality?.();
      const displayed = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
      // 減少はカウンタのリセットなので、数えずに基準だけ取り直す。
      const result = displayed > lastDisplayed;
      lastDisplayed = displayed;
      return result;
    },
    dispose: () => {},
  };
}
