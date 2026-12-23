/** 打鍵ごとの静止画を JPEG にする。描画とエンコードをタイピングのスレッドから外すためのワーカー。 */
import type { EncodeStillRequest, StillEncoderResponse } from '../infra/stillEncoderProtocol';

const JPEG_QUALITY = 0.8;

let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;
try {
  if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(1, 1);
    context = canvas.getContext('2d');
  }
} catch {
  context = null;
}
const supported = context !== null && typeof canvas?.convertToBlob === 'function';

self.onmessage = async (e: MessageEvent<EncodeStillRequest>) => {
  const { id, bitmap, width, height } = e.data;
  try {
    if (!canvas || !context) throw new Error('OffscreenCanvas is not available.');
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // 描画と convertToBlob の呼び出しは同じタスク内なので、次の要求に上書きされない。
    context.drawImage(bitmap, 0, 0, width, height);
    const image = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
    self.postMessage({ type: 'ENCODED', id, image } satisfies StillEncoderResponse);
  } catch (err) {
    console.warn('[Stills] Encoding failed:', err);
    self.postMessage({ type: 'ENCODE_FAILED', id } satisfies StillEncoderResponse);
  } finally {
    bitmap.close();
  }
};

self.postMessage({ type: 'READY', supported } satisfies StillEncoderResponse);
