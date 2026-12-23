import { describe, expect, it } from 'vitest';
import { decodePendingSession, encodePendingSession, MAX_HEADER_BYTES } from '../pendingSession';
import { parseKLE } from '../kleParser';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import type { UnanalyzedSessionData } from '../../types/session';
import type { CalibrationQuality } from '../../types/calibration';

const { data, codes, isSplit } = LAYOUT_PRESETS['jis-standard'];
const layout = parseKLE(data, isSplit, codes);
const matrix = [0.01, 0, 0, 0, 0.01, 0, 0, 0, 1] as const;
const video = new Uint8Array([0, 255, 1, 128, 13, 10]);
const quality: CalibrationQuality = {
  version: 1,
  thresholdU: 0.3,
  maxResidualU: 0.1,
  rmsResidualU: 0.05,
  passed: true,
  manuallyAdjusted: false,
  anchors: [{ key: 'F', hand: 'Left', finger: 'Index', residualU: 0.1, spreadU: 0.02, sampleCount: 9 }],
};
const minimal: UnanalyzedSessionData = {
  blob: new Blob([video], { type: 'video/webm;codecs=vp9' }),
  keystrokes: [{ timestamp: 12.5, key: 'あ', code: 'KeyA' }],
  homography: [...matrix],
};
const full: UnanalyzedSessionData = {
  ...minimal,
  homography: { isSplit: true, left: [...matrix], right: [...matrix] },
  recordingDurationMs: 1234,
  videoOriginOffsetMs: -42,
  calibrationCameraSize: { width: 1280, height: 720 },
  calibrationQuality: quality,
  isMirrored: false,
};

/** A file whose header is the valid one with `patch` applied. */
function fileWith(patch: Record<string, unknown>, videoBytes: Uint8Array<ArrayBuffer> = video): Blob {
  const header = new TextEncoder().encode(JSON.stringify({
    version: 1,
    videoMimeType: 'video/webm',
    keystrokes: minimal.keystrokes,
    homography: minimal.homography,
    layout,
    ...patch,
  }));
  return raw(header.byteLength, header, videoBytes);
}

function raw(length: number, ...parts: BlobPart[]): Blob {
  const prefix = new DataView(new ArrayBuffer(4));
  prefix.setUint32(0, length, true);
  return new Blob(['STWPEND1', prefix.buffer, ...parts]);
}

const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe('pending session file', () => {
  it.each([['single homography, no optional fields', minimal], ['split homography, all fields', full]])(
    'round-trips: %s',
    async (_, input) => {
      const decoded = await decodePendingSession(encodePendingSession(input, layout));
      const { blob, ...metadata } = decoded.data;
      const { blob: original, ...expected } = input;
      expect(metadata).toEqual(expected);
      expect(decoded.layout).toEqual(layout);
      expect(blob.type).toBe(original!.type);
      expect(await bytes(blob)).toEqual(video);
    }
  );

  it('never writes keystroke stills', async () => {
    const stills = {
      width: 2,
      height: 2,
      items: [{ timestampMs: 1, keystrokeIndices: [0], image: new Blob(['jpeg']) }],
      stats: { skipped: 0, failed: 0, timeoutCaptures: 0 },
    };
    const encoded = encodePendingSession({ ...full, stills }, layout);
    expect(await bytes(encoded)).toEqual(await bytes(encodePendingSession(full, layout)));
    expect((await decodePendingSession(encoded)).data).not.toHaveProperty('stills');
    expect((await decodePendingSession(fileWith({ stills: { items: [] } }))).data).not.toHaveProperty('stills');
  });

  it('accepts the unpatched test header', async () => {
    await expect(decodePendingSession(fileWith({}))).resolves.toBeDefined();
  });

  it.each([
    [{ version: 2 }, 'version'],
    [{ videoMimeType: 1 }, 'videoMimeType'],
    [{ homography: [1, 2] }, 'homography'],
    [{ homography: { isSplit: true, left: [...matrix] } }, 'homography.right'],
    [{ keystrokes: {} }, 'keystrokes'],
    [{ keystrokes: [{ timestamp: null, key: 'a', code: 'KeyA' }] }, 'timestamp'],
    [{ keystrokes: [{ timestamp: 1, key: 'a' }] }, 'code'],
    [{ layout: undefined }, 'layout'],
    [{ layout: { width: 1, height: 1, keys: [{ x: 0, y: 0, w: 1, label: 'A' }] } }, 'layout.keys[0].h'],
    [{ layout: { width: 1, height: 1, keys: [], isSplit: 'no' } }, 'layout.isSplit'],
    [{ recordingDurationMs: -1 }, 'recordingDurationMs'],
    [{ videoOriginOffsetMs: 'x' }, 'videoOriginOffsetMs'],
    [{ calibrationCameraSize: { width: 0, height: 720 } }, 'calibrationCameraSize'],
    [{ isMirrored: 'yes' }, 'isMirrored'],
    [{ calibrationQuality: { ...quality, version: 2 } }, 'calibrationQuality.version'],
    [{ calibrationQuality: { ...quality, anchors: [{ ...quality.anchors[0], hand: 'Up' }] } }, 'hand'],
  ])('rejects %j', async (patch, field) => {
    await expect(decodePendingSession(fileWith(patch))).rejects.toThrow(field);
  });

  it('rejects a wrong magic, an empty video and an impossible header length', async () => {
    await expect(decodePendingSession(new Blob(['{"frames":[]}']))).rejects.toThrow('magic');
    await expect(decodePendingSession(fileWith({}, new Uint8Array()))).rejects.toThrow('video');
    await expect(decodePendingSession(raw(0, 'x'))).rejects.toThrow('header length');
    await expect(decodePendingSession(raw(MAX_HEADER_BYTES + 1, 'x'))).rejects.toThrow('header length');
    await expect(decodePendingSession(raw(100, 'x'))).rejects.toThrow('video');
  });

  it('refuses to write an empty video or an oversized header', () => {
    expect(() => encodePendingSession({ ...minimal, blob: new Blob() }, layout)).toThrow('video');
    const huge = { ...minimal, keystrokes: [{ timestamp: 0, key: 'a'.repeat(MAX_HEADER_BYTES), code: 'KeyA' }] };
    expect(() => encodePendingSession(huge, layout)).toThrow('header length');
  });
});
