import { describe, expect, it, vi } from 'vitest';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock('../../infra/createHandLandmarker', () => ({
  createHandLandmarkerWithFallback: create,
}));

import { HandTracker } from '../handTracker';

describe('HandTracker', () => {
  it('can retry after a failure and then exposes the delegate', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    create
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ landmarker: {}, delegate: 'CPU' });
    const tracker = HandTracker.getInstance();

    await expect(tracker.initialize()).rejects.toThrow('offline');
    expect(tracker.getDelegate()).toBeNull();

    await tracker.initialize();
    expect(tracker.getDelegate()).toBe('CPU');
  });
});
