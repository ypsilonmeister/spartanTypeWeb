import { describe, expect, it } from 'vitest';
import { mapMediaPipeResults } from '../mediapipeUtils';

const at = (x: number) => [{ x, y: 0, z: 0 }];

describe('mapMediaPipeResults', () => {
  it.each([null, undefined, {}, { landmarks: [] }])('returns no hands for %j', (results) => {
    expect(mapMediaPipeResults(results)).toEqual([]);
  });

  it('keeps the reported handedness', () => {
    const hands = mapMediaPipeResults({
      landmarks: [at(0.1), at(0.9)],
      handednesses: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]],
    });
    expect(hands.map((h) => h.handedness)).toEqual(['Left', 'Right']);
  });

  it('falls back on the first landmark either side of x = 0.5', () => {
    const hands = mapMediaPipeResults({ landmarks: [at(0.49), at(0.5)] });
    expect(hands.map((h) => h.handedness)).toEqual(['Right', 'Left']);
  });
});
