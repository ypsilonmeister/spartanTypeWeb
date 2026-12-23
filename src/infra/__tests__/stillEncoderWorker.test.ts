import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const postMessage = vi.fn();
let scope: { postMessage: typeof postMessage; onmessage?: (e: unknown) => Promise<void> };

const load = () => import('../../workers/stillEncoder.worker');

beforeEach(() => {
  vi.resetModules();
  postMessage.mockClear();
  scope = { postMessage };
  vi.stubGlobal('self', scope);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const drawImage = vi.fn();
class FakeCanvas {
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  getContext() {
    return { drawImage };
  }
  async convertToBlob(options: { type: string; quality: number }) {
    return { ...options, width: this.width, height: this.height };
  }
}

describe('still encoder worker', () => {
  it('encodes a JPEG at the requested size and closes the bitmap', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    await load();
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'READY', supported: true });
    const bitmap = { close: vi.fn() };
    await scope.onmessage!({ data: { type: 'ENCODE', id: 4, bitmap, width: 960, height: 540 } });
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 960, 540);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: 'ENCODED',
      id: 4,
      image: { type: 'image/jpeg', quality: 0.8, width: 960, height: 540 },
    });
    expect(bitmap.close).toHaveBeenCalled();
  });

  it.each([
    ['no OffscreenCanvas', undefined],
    ['no 2D context', class extends FakeCanvas { getContext() { return null as never; } }],
    ['no convertToBlob', class { getContext() { return {}; } }],
  ])('reports unsupported with %s', async (_, canvas) => {
    vi.stubGlobal('OffscreenCanvas', canvas);
    await load();
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'READY', supported: false });
  });

  it('reports a failed encode and still closes the bitmap', async () => {
    vi.stubGlobal('OffscreenCanvas', class extends FakeCanvas {
      async convertToBlob(): Promise<never> {
        throw new Error('encode');
      }
    });
    await load();
    const bitmap = { close: vi.fn() };
    await scope.onmessage!({ data: { type: 'ENCODE', id: 1, bitmap, width: 2, height: 2 } });
    expect(postMessage).toHaveBeenLastCalledWith({ type: 'ENCODE_FAILED', id: 1 });
    expect(bitmap.close).toHaveBeenCalled();
  });
});
