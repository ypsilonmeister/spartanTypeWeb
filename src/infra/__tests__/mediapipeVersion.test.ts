import { describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { MEDIAPIPE_WASM_URL } from '../handLandmarkerConfig';

describe('MediaPipe WASM version', () => {
  it('matches the installed package, so a bump cannot change only one of them', () => {
    expect(MEDIAPIPE_WASM_URL).toContain(
      `@mediapipe/tasks-vision@${pkg.dependencies['@mediapipe/tasks-vision']}/wasm`
    );
  });
});
