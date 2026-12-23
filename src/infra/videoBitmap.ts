export const MAX_BITMAP_WIDTH = 640;

/**
 * 映像の現在のフレームを、幅が maxWidth 以下になるよう縮小して取り込む (拡大はしない)。
 * 呼び出し側で videoWidth / videoHeight が 0 でないことを確認しておくこと。
 */
export function captureVideoBitmap(
  video: HTMLVideoElement,
  maxWidth = MAX_BITMAP_WIDTH
): Promise<ImageBitmap> {
  const { videoWidth: width, videoHeight: height } = video;
  const resize =
    width > maxWidth
      ? {
          resizeWidth: maxWidth,
          resizeHeight: Math.max(1, Math.round((height * maxWidth) / width)),
        }
      : undefined;
  return createImageBitmap(video, resize);
}
