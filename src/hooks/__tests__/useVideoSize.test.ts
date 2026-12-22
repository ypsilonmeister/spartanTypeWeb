import { beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = await vi.hoisted(async () => (await import('./reactStandIn')).createReactStandIn());
vi.mock('react', () => runtime);

import { useVideoSize } from '../useVideoSize';

function fakeVideo(width: number, height: number) {
  const target = new EventTarget();
  return Object.assign(target, { videoWidth: width, videoHeight: height });
}

describe('useVideoSize', () => {
  let video = fakeVideo(1280, 720);
  const videoRef = { current: null as unknown as HTMLVideoElement };
  const streamA = {} as MediaStream;
  const render = (stream: MediaStream | null) => {
    runtime.renderOnce(() => useVideoSize(videoRef, stream));
    return runtime.renderOnce(() => useVideoSize(videoRef, stream));
  };

  beforeEach(() => {
    runtime.reset();
    video = fakeVideo(1280, 720);
    videoRef.current = video as unknown as HTMLVideoElement;
  });

  it('reads an already loaded video and follows resize', () => {
    expect(render(streamA)).toEqual({ width: 1280, height: 720 });
    Object.assign(video, { videoWidth: 720, videoHeight: 1280 });
    video.dispatchEvent(new Event('resize'));
    expect(render(streamA)).toEqual({ width: 720, height: 1280 });
  });

  it('is null as soon as the stream is removed or replaced, without emptied', () => {
    render(streamA);
    expect(runtime.renderOnce(() => useVideoSize(videoRef, null))).toBeNull();
    render(streamA);
    Object.assign(video, { videoWidth: 0, videoHeight: 0 });
    expect(runtime.renderOnce(() => useVideoSize(videoRef, {} as MediaStream))).toBeNull();
  });
});
