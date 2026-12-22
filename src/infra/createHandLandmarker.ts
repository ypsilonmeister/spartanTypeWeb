import { HandLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { createHandLandmarkerOptions, MEDIAPIPE_WASM_URL } from './handLandmarkerConfig';

export type HandLandmarkerDelegate = 'GPU' | 'CPU';

/** MediaPipe can reject with a DOM Event (failed script load), which has no message. */
export function describeFailure(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  const text = String(error);
  return text.startsWith('[object') || !text.trim() ? 'failed to load a required file' : text;
}

/**
 * GPU first, then CPU: the GPU delegate is known to fail on some devices (e.g.
 * Android tablets inside a Web Worker). Shared by calibration and the worker.
 * A fileset failure rejects at once, since changing delegate cannot fix it.
 */
export async function createHandLandmarkerWithFallback(): Promise<{
  landmarker: HandLandmarker;
  delegate: HandLandmarkerDelegate;
}> {
  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
  const create = (delegate: HandLandmarkerDelegate) =>
    HandLandmarker.createFromOptions(vision, createHandLandmarkerOptions(delegate));

  try {
    return { landmarker: await create('GPU'), delegate: 'GPU' };
  } catch (gpuError) {
    console.warn('GPU delegate init failed, falling back to CPU:', gpuError);
    try {
      return { landmarker: await create('CPU'), delegate: 'CPU' };
    } catch (cpuError) {
      throw new Error(
        `GPU: ${describeFailure(gpuError)} / CPU: ${describeFailure(cpuError)}`,
        { cause: cpuError }
      );
    }
  }
}
