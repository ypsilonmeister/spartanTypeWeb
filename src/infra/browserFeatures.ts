import type { BrowserFeatures } from '../domain/browserCompatibility';
import {
  probeRecordingEnvironment,
  selectSupportedRecordingMimeType,
} from '../utils/mediaRecording';

/** One throwing API must not break startup, so every probe fails closed. */
function safe<T>(probe: () => T, fallback: T): T {
  try {
    return probe();
  } catch {
    return fallback;
  }
}

function canCreateWebgl2(createCanvas: () => HTMLCanvasElement | OffscreenCanvas): boolean {
  return safe(() => {
    const gl = createCanvas().getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return false;
    try {
      return true;
    } finally {
      // Browsers cap live contexts; release ours straight away.
      safe(() => gl.getExtension('WEBGL_lose_context')?.loseContext(), undefined);
    }
  }, false);
}

/**
 * Feature detection only (no user-agent checks). The offscreen WebGL2 probe runs
 * on the main thread, so the worker's own init result stays authoritative.
 */
export function detectBrowserFeatures(): BrowserFeatures {
  const recording = safe(() => probeRecordingEnvironment(null), {
    hasStream: false,
    hasMediaRecorder: false,
    hasCanvasCaptureStream: false,
    isTypeSupported: undefined,
  });
  const { isTypeSupported } = recording;

  return {
    // Only an explicit `false` counts: unknown must not produce an HTTPS blocker.
    secureContext: safe(() => globalThis.isSecureContext !== false, true),
    getUserMedia: safe(
      () => typeof globalThis.navigator?.mediaDevices?.getUserMedia === 'function',
      false
    ),
    peerConnection: safe(() => typeof RTCPeerConnection === 'function', false),
    worker: safe(() => typeof Worker === 'function', false),
    webAssembly: safe(() => typeof WebAssembly === 'object', false),
    createImageBitmap: safe(() => typeof createImageBitmap === 'function', false),
    mediaRecorder: recording.hasMediaRecorder,
    canvasCaptureStream: recording.hasCanvasCaptureStream,
    recordingMimeType: isTypeSupported
      ? safe(() => selectSupportedRecordingMimeType(isTypeSupported) ?? null, null)
      : null,
    videoFrameCallback: safe(
      () =>
        typeof HTMLVideoElement !== 'undefined' &&
        typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function',
      false
    ),
    webgl2: canCreateWebgl2(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      return canvas;
    }),
    offscreenWebgl2: canCreateWebgl2(() => new OffscreenCanvas(1, 1)),
  };
}
