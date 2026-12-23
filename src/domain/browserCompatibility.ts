/** Features the app depends on, as observed by `infra/browserFeatures.ts`. */
export interface BrowserFeatures {
  secureContext: boolean;
  getUserMedia: boolean;
  peerConnection: boolean;
  worker: boolean;
  webAssembly: boolean;
  createImageBitmap: boolean;
  mediaRecorder: boolean;
  canvasCaptureStream: boolean;
  /** null: no preferred type was confirmed, including when the recording APIs are absent. */
  recordingMimeType: string | null;
  videoFrameCallback: boolean;
  webgl2: boolean;
  offscreenWebgl2: boolean;
}

export type CompatibilityLevel = 'supported' | 'limited' | 'blocked';

export type CompatibilityIssueId =
  | 'insecure-context'
  | 'no-camera-source'
  | 'no-local-camera'
  | 'no-phone-camera'
  | 'no-worker'
  | 'no-webassembly'
  | 'no-image-bitmap'
  | 'no-recording'
  | 'unconfirmed-recording-format'
  | 'no-gpu'
  | 'no-video-frame-callback';

export interface CompatibilityIssue {
  id: CompatibilityIssueId;
  severity: 'blocker' | 'limitation';
}

export interface CompatibilityReport {
  level: CompatibilityLevel;
  issues: CompatibilityIssue[];
}

/** At most one camera finding: the first matching row explains the others. */
function evaluateCamera(f: BrowserFeatures): CompatibilityIssue | null {
  // WebRTC exists on http:// origins, but the phone would open the same
  // insecure origin and be refused its camera too.
  if (!f.secureContext && !f.getUserMedia) {
    return { id: 'insecure-context', severity: 'blocker' };
  }
  if (!f.getUserMedia && !f.peerConnection) {
    return { id: 'no-camera-source', severity: 'blocker' };
  }
  if (!f.getUserMedia) return { id: 'no-local-camera', severity: 'limitation' };
  if (!f.peerConnection) return { id: 'no-phone-camera', severity: 'limitation' };
  return null;
}

export function evaluateCompatibility(f: BrowserFeatures): CompatibilityReport {
  const issues: CompatibilityIssue[] = [];
  const blocker = (id: CompatibilityIssueId) => issues.push({ id, severity: 'blocker' });
  const limitation = (id: CompatibilityIssueId) => issues.push({ id, severity: 'limitation' });

  const camera = evaluateCamera(f);
  if (camera) issues.push(camera);

  if (!f.worker) blocker('no-worker');
  if (!f.webAssembly) blocker('no-webassembly');
  if (!f.createImageBitmap) blocker('no-image-bitmap');

  if (!f.mediaRecorder || !f.canvasCaptureStream) {
    limitation('no-recording');
  } else if (f.recordingMimeType === null) {
    limitation('unconfirmed-recording-format');
  }

  // MediaPipe needs WebGL2 even on the CPU delegate: without it init succeeds
  // but every detection throws (checked in Chromium, calibration and worker).
  if (!(f.webgl2 && f.offscreenWebgl2)) blocker('no-gpu');
  if (!f.videoFrameCallback) limitation('no-video-frame-callback');

  const level: CompatibilityLevel = issues.some((i) => i.severity === 'blocker')
    ? 'blocked'
    : issues.length > 0
      ? 'limited'
      : 'supported';

  return { level, issues };
}
