import { describe, expect, it } from 'vitest';
import { createVideoFrameGate } from '../videoFrameGate';

describe('createVideoFrameGate without requestVideoFrameCallback', () => {
  const setup = () => {
    const quality = { totalVideoFrames: 0, droppedVideoFrames: 0 };
    const gate = createVideoFrameGate({
      getVideoPlaybackQuality: () => ({ ...quality }),
    } as unknown as HTMLVideoElement);
    const take = (total: number, dropped: number) => {
      Object.assign(quality, { totalVideoFrames: total, droppedVideoFrames: dropped });
      return gate.takeNewFrame();
    };
    return take;
  };

  it('reports only increases in displayed frames', () => {
    const take = setup();
    expect(take(0, 0)).toBe(false);
    expect(take(1, 0)).toBe(true);
    expect(take(1, 0)).toBe(false);
    expect(take(2, 1)).toBe(false);
    expect(take(3, 1)).toBe(true);
  });

  it('does not count a counter reset', () => {
    const take = setup();
    expect(take(100, 10)).toBe(true);
    expect(take(3, 0)).toBe(false);
    expect(take(3, 0)).toBe(false);
    expect(take(4, 0)).toBe(true);
  });
});
