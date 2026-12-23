/**
 * A recording that has not been analysed yet, as one file:
 * magic (8 bytes), header length (uint32 LE), UTF-8 JSON header, video bytes.
 */
import { createValidator } from '../domain/validation';
import type { KeyboardLayout } from '../types/kle';
import type { UnanalyzedSessionData } from '../types/session';

export const PENDING_SESSION_EXTENSION = '.spartan-pending';
export const MAX_HEADER_BYTES = 16 * 1024 * 1024;
const MAGIC = 'STWPEND1';
const PREFIX_BYTES = MAGIC.length + 4;

export interface PendingSession {
  data: UnanalyzedSessionData & { blob: Blob };
  /** The layout in effect when recording; calibration may have changed since. */
  layout: KeyboardLayout;
}

const validator = createValidator('pending session');

function checkHeaderLength(length: number): void {
  if (length < 1 || length > MAX_HEADER_BYTES) {
    validator.fail('header length', `between 1 and ${MAX_HEADER_BYTES} bytes`);
  }
}

export function encodePendingSession(data: UnanalyzedSessionData, layout: KeyboardLayout): Blob {
  const { blob, ...metadata } = data;
  // Stills stay in memory only: camera images, and JSON cannot carry their Blobs.
  delete metadata.stills;
  if (!blob || blob.size === 0) return validator.fail('video', 'non-empty');

  const header = new TextEncoder().encode(
    JSON.stringify({ ...metadata, version: 1, videoMimeType: blob.type, layout })
  );
  checkHeaderLength(header.byteLength);

  const length = new DataView(new ArrayBuffer(4));
  length.setUint32(0, header.byteLength, true);
  return new Blob([MAGIC, length.buffer, header, blob], { type: 'application/octet-stream' });
}

export async function isPendingSession(file: Blob): Promise<boolean> {
  const magic = await file.slice(0, MAGIC.length).arrayBuffer();
  return new TextDecoder().decode(magic) === MAGIC;
}

function calibrationQuality(value: unknown): void {
  const { fail, object, array, str, bool, numbers } = validator;
  const quality = object(value, 'calibrationQuality');
  if (quality.version !== 1) fail('calibrationQuality.version', '1');
  numbers(quality, ['thresholdU', 'maxResidualU', 'rmsResidualU'], 'calibrationQuality');
  bool(quality.passed, 'calibrationQuality.passed');
  bool(quality.manuallyAdjusted, 'calibrationQuality.manuallyAdjusted');
  array(quality.anchors, 'calibrationQuality.anchors').forEach((raw, i) => {
    const field = `calibrationQuality.anchors[${i}]`;
    const anchor = object(raw, field);
    str(anchor.key, `${field}.key`);
    str(anchor.finger, `${field}.finger`);
    if (anchor.hand !== 'Left' && anchor.hand !== 'Right') fail(`${field}.hand`, '"Left" or "Right"');
    numbers(anchor, ['residualU', 'spreadU', 'sampleCount'], field);
  });
}

export async function decodePendingSession(file: Blob): Promise<PendingSession> {
  const { fail, object, num, str, bool, numbers } = validator;
  if (!(await isPendingSession(file))) fail('magic', MAGIC);
  if (file.size < PREFIX_BYTES) fail('file', 'longer than its prefix');

  const prefix = await file.slice(MAGIC.length, PREFIX_BYTES).arrayBuffer();
  const length = new DataView(prefix).getUint32(0, true);
  checkHeaderLength(length);
  const videoStart = PREFIX_BYTES + length;
  if (videoStart >= file.size) fail('video', 'non-empty');

  const text = await file.slice(PREFIX_BYTES, videoStart).arrayBuffer();
  const header = object(JSON.parse(new TextDecoder().decode(text)), 'header');
  if (header.version !== 1) fail('version', '1');
  str(header.videoMimeType, 'videoMimeType');
  validator.homography(header.homography);
  validator.keystrokes(header.keystrokes);
  validator.layout(header.layout);

  const {
    recordingDurationMs,
    videoOriginOffsetMs,
    calibrationCameraSize,
    isMirrored,
  } = header;
  if (recordingDurationMs !== undefined) {
    num(recordingDurationMs, 'recordingDurationMs');
    if ((recordingDurationMs as number) < 0) fail('recordingDurationMs', 'at least 0');
  }
  if (videoOriginOffsetMs !== undefined) num(videoOriginOffsetMs, 'videoOriginOffsetMs');
  if (calibrationCameraSize !== undefined) {
    numbers(calibrationCameraSize, ['width', 'height'], 'calibrationCameraSize');
    const { width, height } = calibrationCameraSize as { width: number; height: number };
    if (width <= 0 || height <= 0) fail('calibrationCameraSize', 'positive');
  }
  if (isMirrored !== undefined) bool(isMirrored, 'isMirrored');
  if (header.calibrationQuality !== undefined) calibrationQuality(header.calibrationQuality);

  const { videoMimeType, layout, ...metadata } = header;
  delete metadata.version;
  delete metadata.stills;
  return {
    data: {
      ...(metadata as unknown as Omit<UnanalyzedSessionData, 'blob'>),
      blob: file.slice(videoStart, file.size, videoMimeType as string),
    },
    layout: layout as KeyboardLayout,
  };
}
