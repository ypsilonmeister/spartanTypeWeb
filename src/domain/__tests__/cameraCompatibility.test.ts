import { describe, expect, it } from 'vitest';
import { findCameraMismatch, findStartBlock } from '../cameraCompatibility';

const calibrated = { size: { width: 1280, height: 720 }, source: 'local' as const };
const live = (width: number, height: number) => ({ size: { width, height }, source: 'local' as const });

describe('findCameraMismatch', () => {
  it.each([[640, 360], [854, 480], [426, 240]])('accepts %ix%i', (w, h) => {
    expect(findCameraMismatch(calibrated, live(w, h))).toBeNull();
  });

  it.each([[640, 480], [1280, 800], [720, 1280]])('rejects %ix%i', (w, h) => {
    expect(findCameraMismatch(calibrated, live(w, h))).toBe('aspect');
  });

  it('applies a 1% tolerance on both sides', () => {
    const square = { size: { width: 1000, height: 1000 } };
    expect(findCameraMismatch(square, live(1009, 1000))).toBeNull();
    expect(findCameraMismatch(square, live(991, 1000))).toBeNull();
    expect(findCameraMismatch(square, live(1011, 1000))).toBe('aspect');
    expect(findCameraMismatch(square, live(989, 1000))).toBe('aspect');
  });

  it('reports a source mismatch without a live frame', () => {
    expect(findCameraMismatch(calibrated, { size: null, source: 'remote' })).toBe('source');
  });

  it.each([0, -1, NaN, Infinity])('skips the aspect check for a size of %s', (bad) => {
    expect(findCameraMismatch(calibrated, live(bad, 480))).toBeNull();
    expect(findCameraMismatch(calibrated, live(640, bad))).toBeNull();
    expect(findCameraMismatch({ size: { width: bad, height: 720 } }, live(640, 480))).toBeNull();
  });

  it('skips what an old config does not know', () => {
    expect(findCameraMismatch({}, { size: { width: 640, height: 480 }, source: 'remote' })).toBeNull();
  });
});

describe('findStartBlock', () => {
  it('needs a frame in offline mode only', () => {
    for (const current of [live(0, 720), live(1280, 0), { size: null, source: 'local' as const }]) {
      expect(findStartBlock(calibrated, current, 'offline')).toBe('no-frame');
      expect(findStartBlock(calibrated, current, 'realtime')).toBeNull();
    }
  });

  it('blocks both modes on a mismatch', () => {
    for (const mode of ['offline', 'realtime'] as const) {
      expect(findStartBlock(calibrated, live(640, 480), mode)).toBe('aspect');
      expect(findStartBlock(calibrated, live(1280, 720), mode)).toBeNull();
    }
  });
});
