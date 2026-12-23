import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectBrowserFeatures } from '../browserFeatures';

const loseContext = vi.fn();
const gl = { getExtension: () => ({ loseContext }) };

function stubRecording(isTypeSupported?: (type: string) => boolean) {
  class Recorder {}
  if (isTypeSupported) Object.assign(Recorder, { isTypeSupported });
  class CanvasElement {
    captureStream() {}
  }
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal('HTMLCanvasElement', CanvasElement);
}

function stubWebgl(getContext: () => unknown) {
  vi.stubGlobal('document', { createElement: () => ({ getContext }) });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext = getContext;
    }
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  loseContext.mockClear();
});

describe('detectBrowserFeatures', () => {
  it('reports absent APIs as false without throwing', () => {
    for (const name of [
      'RTCPeerConnection',
      'Worker',
      'WebAssembly',
      'createImageBitmap',
      'MediaRecorder',
      'HTMLCanvasElement',
      'HTMLVideoElement',
      'document',
      'OffscreenCanvas',
      'navigator',
    ]) {
      vi.stubGlobal(name, undefined);
    }

    expect(detectBrowserFeatures()).toEqual({
      secureContext: true,
      getUserMedia: false,
      peerConnection: false,
      worker: false,
      webAssembly: false,
      createImageBitmap: false,
      mediaRecorder: false,
      canvasCaptureStream: false,
      recordingMimeType: null,
      videoFrameCallback: false,
      webgl2: false,
      offscreenWebgl2: false,
    });
  });

  it('selects MP4 when it is the only supported type (Safari-like)', () => {
    stubRecording((type) => type === 'video/mp4');
    expect(detectBrowserFeatures().recordingMimeType).toBe('video/mp4');
  });

  it('confirms no type when isTypeSupported is absent', () => {
    stubRecording();
    const features = detectBrowserFeatures();
    expect(features.mediaRecorder).toBe(true);
    expect(features.recordingMimeType).toBeNull();
  });

  it('survives a throwing isTypeSupported', () => {
    stubRecording(() => {
      throw new Error('boom');
    });
    expect(detectBrowserFeatures().recordingMimeType).toBeNull();
  });

  it('survives a throwing getContext', () => {
    stubWebgl(() => {
      throw new Error('boom');
    });
    const features = detectBrowserFeatures();
    expect(features.webgl2).toBe(false);
    expect(features.offscreenWebgl2).toBe(false);
  });

  it('releases both probe contexts', () => {
    stubWebgl(() => gl);
    const features = detectBrowserFeatures();
    expect(features.webgl2).toBe(true);
    expect(features.offscreenWebgl2).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(2);
  });
});
