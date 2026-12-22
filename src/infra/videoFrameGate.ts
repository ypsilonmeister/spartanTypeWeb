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

  // 非対応ブラウザではフレーム数の増加を見る。
  let lastCount = 0;
  return {
    takeNewFrame: () => {
      const count = video.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
      const result = count > 0 && count !== lastCount;
      lastCount = count;
      return result;
    },
    dispose: () => {},
  };
}
