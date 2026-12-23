import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStillFrameSource } from '../stillFrameSource';
import type { FrameDecision } from '../frameSource';

const RECT = { x: 1, y: 2, width: 3, height: 4 };
const two: FrameDecision = { action: 'capture', regions: [{ id: 'a', rect: RECT }, { id: 'b' }] };

let closed: string[];
let createBitmap: ReturnType<typeof vi.fn>;
const bitmap = (name: string) => ({ name, close: vi.fn(() => closed.push(name)) });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(decide: (timestampMs: number) => FrameDecision, count = 3) {
  const log: string[] = [];
  const handlers = {
    decideFrame: vi.fn((t: number) => {
      log.push(`decide ${t}`);
      return decide(t);
    }),
    onFrame: vi.fn((_: unknown, t: number, id: string) => log.push(`frame ${t} ${id}`)),
    onLoaded: vi.fn(() => log.push('loaded')),
    onEnded: vi.fn(() => log.push('ended')),
    onError: vi.fn(),
    onFrameError: vi.fn((t: number) => log.push(`bad ${t}`)),
  };
  const canvas = { width: 0, height: 0 };
  const source = createStillFrameSource({
    ...handlers,
    canvas: canvas as HTMLCanvasElement,
    stills: {
      width: 960,
      height: 540,
      items: Array.from({ length: count }, (_, i) => ({
        timestampMs: (i + 1) * 100,
        keystrokeIndices: [i],
        image: { id: i } as unknown as Blob,
      })),
      stats: { skipped: 0, failed: 0, timeoutCaptures: 0 },
    },
  });
  return { source, handlers, canvas, log };
}

beforeEach(() => {
  closed = [];
  createBitmap = vi.fn(async (input: { id?: number }, x?: number) =>
    bitmap(input.id !== undefined ? 'decoded' : x === undefined ? 'full' : 'crop')
  );
  vi.stubGlobal('createImageBitmap', createBitmap);
});

afterEach(() => vi.unstubAllGlobals());

describe('still frame source', () => {
  it('sizes the canvas and loads once, then supplies the stills in order', async () => {
    const { source, handlers, canvas, log } = setup((t) => (t === 200 ? 'skip' : two));
    source.start();
    expect(canvas).toEqual({ width: 960, height: 540 });
    await flush();
    expect(handlers.onLoaded).toHaveBeenCalledExactlyOnceWith(960, 540);
    expect(log).toEqual([
      'loaded',
      'decide 100', 'frame 100 a', 'frame 100 b',
      'decide 200',
      'decide 300', 'frame 300 a', 'frame 300 b',
      'ended',
    ]);
    expect(closed).toEqual(['decoded', 'decoded']);
    expect(createBitmap).toHaveBeenCalledWith(expect.anything(), 1, 2, 3, 4);
  });

  it('delivers all regions in one task', async () => {
    const { source, handlers } = setup(() => two, 1);
    let other: ((value: unknown) => void) | undefined;
    createBitmap.mockImplementation((input: { id?: number }, x?: number) => {
      if (input.id !== undefined) return Promise.resolve(bitmap('decoded'));
      if (x !== undefined) return Promise.resolve(bitmap('crop'));
      return new Promise((resolve) => (other = resolve));
    });
    source.start();
    await flush();
    expect(handlers.onFrame).not.toHaveBeenCalled();
    other!(bitmap('full'));
    await flush();
    expect(handlers.onFrame).toHaveBeenCalledTimes(2);
  });

  it('asks again for the same still after wait and resume', async () => {
    let blocked = true;
    const { source, handlers, log } = setup(() => (blocked ? 'wait' : two), 1);
    source.resume();
    source.start();
    await flush();
    expect(handlers.onEnded).not.toHaveBeenCalled();
    blocked = false;
    source.resume();
    source.resume();
    await flush();
    expect(log).toEqual(['loaded', 'decide 100', 'decide 100', 'frame 100 a', 'frame 100 b', 'ended']);
  });

  it('closes everything when cancelled during decoding', async () => {
    const { source, handlers } = setup(() => two);
    source.start();
    source.cancel();
    await flush();
    expect(closed).toEqual(['decoded']);
    expect(handlers.onFrame).not.toHaveBeenCalled();
    expect(handlers.onEnded).not.toHaveBeenCalled();
  });

  it('closes everything when cancelled while cutting regions', async () => {
    const { source, handlers } = setup(() => two, 1);
    createBitmap.mockImplementation(async (input: { id?: number }) => {
      if (input.id === undefined) source.cancel();
      return bitmap(input.id === undefined ? 'region' : 'decoded');
    });
    source.start();
    await flush();
    expect(closed.sort()).toEqual(['decoded', 'region', 'region']);
    expect(handlers.onFrame).not.toHaveBeenCalled();
  });

  it('closes the sibling of a failed region, reports the still and goes on', async () => {
    const { source, handlers, log } = setup(() => two, 2);
    createBitmap.mockImplementationOnce(async () => bitmap('decoded'));
    createBitmap.mockImplementationOnce(async () => bitmap('crop'));
    createBitmap.mockImplementationOnce(async () => {
      throw new Error('region');
    });
    source.start();
    await flush();
    expect(closed.slice(0, 2)).toEqual(['crop', 'decoded']);
    expect(log).toContain('bad 100');
    expect(log).toContain('frame 200 a');
    expect(handlers.onEnded).toHaveBeenCalledOnce();
  });

  it('reports a still that cannot be decoded', async () => {
    const { source, handlers } = setup(() => two, 1);
    createBitmap.mockRejectedValueOnce(new Error('decode'));
    source.start();
    await flush();
    expect(handlers.onFrameError).toHaveBeenCalledExactlyOnceWith(100, expect.any(Error));
    expect(handlers.onError).not.toHaveBeenCalled();
    expect(handlers.onEnded).toHaveBeenCalledOnce();
  });
});
