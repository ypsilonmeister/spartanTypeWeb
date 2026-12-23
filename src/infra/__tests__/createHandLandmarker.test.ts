import { beforeEach, describe, expect, it, vi } from 'vitest';

const { forVisionTasks, createFromOptions } = vi.hoisted(() => ({
  forVisionTasks: vi.fn(),
  createFromOptions: vi.fn(),
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks },
  HandLandmarker: { createFromOptions },
}));

import { createHandLandmarkerWithFallback, describeFailure } from '../createHandLandmarker';

const delegates = () =>
  createFromOptions.mock.calls.map(([, options]) => options.baseOptions.delegate);

beforeEach(() => {
  forVisionTasks.mockReset().mockResolvedValue({});
  createFromOptions.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('createHandLandmarkerWithFallback', () => {
  it('uses the GPU when it works', async () => {
    createFromOptions.mockResolvedValue('landmarker');
    await expect(createHandLandmarkerWithFallback()).resolves.toEqual({
      landmarker: 'landmarker',
      delegate: 'GPU',
    });
    expect(delegates()).toEqual(['GPU']);
  });

  it('falls back to the CPU', async () => {
    createFromOptions.mockRejectedValueOnce(new Error('no gpu')).mockResolvedValue('landmarker');
    await expect(createHandLandmarkerWithFallback()).resolves.toMatchObject({ delegate: 'CPU' });
    expect(delegates()).toEqual(['GPU', 'CPU']);
  });

  it('reports both reasons when both delegates fail', async () => {
    createFromOptions
      .mockRejectedValueOnce(new Error('no gpu'))
      .mockRejectedValueOnce(new Error('no cpu'));
    await expect(createHandLandmarkerWithFallback()).rejects.toThrow(
      'GPU: no gpu / CPU: no cpu'
    );
  });

  it('never describes a rejected DOM Event as [object Event]', () => {
    expect(describeFailure(new Event('error'))).toBe('failed to load a required file');
  });

  it('does not try a delegate when the fileset fails', async () => {
    forVisionTasks.mockRejectedValue(new Error('offline'));
    await expect(createHandLandmarkerWithFallback()).rejects.toThrow('offline');
    expect(createFromOptions).not.toHaveBeenCalled();
  });
});
