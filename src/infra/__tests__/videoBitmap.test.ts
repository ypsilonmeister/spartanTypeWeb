import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureVideoBitmap } from '../videoBitmap';

const create = vi.fn(async () => ({}) as ImageBitmap);
beforeEach(() => {
  vi.stubGlobal('createImageBitmap', create);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('captureVideoBitmap', () => {
  it.each([
    [1280, 720, { resizeWidth: 640, resizeHeight: 360 }],
    [720, 1280, { resizeWidth: 640, resizeHeight: 1138 }],
    [4000, 1, { resizeWidth: 640, resizeHeight: 1 }],
    [640, 480, undefined],
    [320, 240, undefined],
  ])('%i x %i', async (videoWidth, videoHeight, resize) => {
    const video = { videoWidth, videoHeight } as HTMLVideoElement;
    await captureVideoBitmap(video);
    expect(create).toHaveBeenCalledWith(video, resize);
  });
});
