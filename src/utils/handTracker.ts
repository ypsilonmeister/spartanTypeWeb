import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { createHandLandmarkerWithFallback } from '../infra/createHandLandmarker';
import type { HandLandmarkerDelegate } from '../infra/createHandLandmarker';

export class HandTracker {
  private static instance: HandTracker | null = null;
  private landmarker: HandLandmarker | null = null;
  private delegate: HandLandmarkerDelegate | null = null;
  private isInitialized = false;
  private initPromise: Promise<void> | null = null;

  private constructor() {}

  public static getInstance(): HandTracker {
    if (!HandTracker.instance) {
      HandTracker.instance = new HandTracker();
    }
    return HandTracker.instance;
  }

  public async initialize(): Promise<void> {
    if (this.isInitialized) return Promise.resolve();
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const { landmarker, delegate } = await createHandLandmarkerWithFallback();
        this.landmarker = landmarker;
        this.delegate = delegate;
        this.isInitialized = true;
      } catch (error) {
        console.error('Failed to initialize HandLandmarker:', error);
        throw error;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  /** The delegate in use, or null before initialization succeeds. */
  public getDelegate(): HandLandmarkerDelegate | null {
    return this.delegate;
  }

  public detectForVideo(videoElement: HTMLVideoElement, timestamp: number) {
    if (!this.isInitialized || !this.landmarker) {
      return null;
    }
    return this.landmarker.detectForVideo(videoElement, timestamp);
  }
}
