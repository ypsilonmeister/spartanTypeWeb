import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@mediapipe/tasks-vision', () => ({ HandLandmarker: {}, FilesetResolver: {} }));

const scope = { postMessage: vi.fn(), onmessage: null as ((e: unknown) => void) | null };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('handTracker worker DETECT without a landmarker', () => {
  it.each([{ image: { close: vi.fn() } }, { image: undefined }])(
    'replies with DETECT_ERROR (%o)',
    async ({ image }) => {
      vi.stubGlobal('self', scope);
      await import('../../workers/handTracker.worker');
      scope.postMessage.mockClear();

      scope.onmessage!({ data: { type: 'DETECT', image, timestamp: 5, requestId: 'realtime:1' } });
      // DETECT はキューを通るので、返信は非同期になる。
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(scope.postMessage).toHaveBeenCalledTimes(1);
      expect(scope.postMessage.mock.calls[0][0]).toMatchObject({
        type: 'DETECT_ERROR',
        timestamp: 5,
        requestId: 'realtime:1',
      });
      if (image) expect(image.close).toHaveBeenCalledTimes(1);
    }
  );
});
