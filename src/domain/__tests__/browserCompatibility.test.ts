import { describe, expect, it } from 'vitest';
import { evaluateCompatibility } from '../browserCompatibility';
import type { BrowserFeatures, CompatibilityIssue } from '../browserCompatibility';

const ALL: BrowserFeatures = {
  secureContext: true,
  getUserMedia: true,
  peerConnection: true,
  worker: true,
  webAssembly: true,
  createImageBitmap: true,
  mediaRecorder: true,
  canvasCaptureStream: true,
  recordingMimeType: 'video/webm',
  videoFrameCallback: true,
  webgl2: true,
  offscreenWebgl2: true,
};

const evaluate = (overrides: Partial<BrowserFeatures>) =>
  evaluateCompatibility({ ...ALL, ...overrides });

describe('evaluateCompatibility', () => {
  it('reports supported when everything is present', () => {
    expect(evaluate({})).toEqual({ level: 'supported', issues: [] });
  });

  it.each<[Partial<BrowserFeatures>, CompatibilityIssue['id'], CompatibilityIssue['severity']]>([
    [{ secureContext: false, getUserMedia: false }, 'insecure-context', 'blocker'],
    [{ getUserMedia: false, peerConnection: false }, 'no-camera-source', 'blocker'],
    [{ getUserMedia: false }, 'no-local-camera', 'limitation'],
    [{ peerConnection: false }, 'no-phone-camera', 'limitation'],
    [{ worker: false }, 'no-worker', 'blocker'],
    [{ webAssembly: false }, 'no-webassembly', 'blocker'],
    [{ createImageBitmap: false }, 'no-image-bitmap', 'blocker'],
    [{ mediaRecorder: false }, 'no-recording', 'limitation'],
    [{ canvasCaptureStream: false }, 'no-recording', 'limitation'],
    [{ recordingMimeType: null }, 'unconfirmed-recording-format', 'limitation'],
    [{ webgl2: false }, 'no-gpu', 'blocker'],
    [{ offscreenWebgl2: false }, 'no-gpu', 'blocker'],
    [{ videoFrameCallback: false }, 'no-video-frame-callback', 'limitation'],
  ])('%o gives %s (%s)', (overrides, id, severity) => {
    expect(evaluate(overrides)).toEqual({
      level: severity === 'blocker' ? 'blocked' : 'limited',
      issues: [{ id, severity }],
    });
  });

  it('does not offer the phone camera on an insecure origin that still has WebRTC', () => {
    const report = evaluate({ secureContext: false, getUserMedia: false, peerConnection: true });
    expect(report.issues).toEqual([{ id: 'insecure-context', severity: 'blocker' }]);
  });

  it('never reports an unconfirmed format when recording is unavailable', () => {
    const report = evaluate({ mediaRecorder: false, recordingMimeType: null });
    expect(report.issues.map((i) => i.id)).toEqual(['no-recording']);
  });

  it('is blocked when a blocker and a limitation coexist', () => {
    expect(evaluate({ worker: false, videoFrameCallback: false }).level).toBe('blocked');
  });
});
