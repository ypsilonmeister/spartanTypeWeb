/**
 * Compares which frame each targeting policy judges (Issue #26), on a synthetic video grid.
 * SYNTHETIC: this is arithmetic about frame timing and says nothing about real accuracy.
 * `POLICY_TABLE=1 npx vitest run framePolicy` prints the sweep.
 */
import { describe, expect, it } from 'vitest';
import { createFrameTargetSelector } from '../frameTargetSelector';

const POLICIES = {
  A: { offsetsMs: [0], corrected: false },
  B: { offsetsMs: [0], corrected: true },
  C: { offsetsMs: [-40], corrected: true },
  D: { offsetsMs: [-67, 0], corrected: true },
};
type Policy = keyof typeof POLICIES;

const ORIGINS = [-80, -40, 0, 40];
const FRAME_INTERVALS = [67, 83];
const LATENCIES = [0, 50, 100];
const KEY_INTERVALS = [80, 150, 220];
const STROKES = 200;

/**
 * The real video frame at video time v is at session time v + origin. Per stroke, relative to
 * the keydown: `own` is the frame its last target captures, `judged` is the nearest captured
 * frame, which the app actually uses and which can belong to a neighbouring stroke.
 */
function run(policy: Policy, origin: number, frameMs: number, keyMs: number) {
  const { offsetsMs, corrected } = POLICIES[policy];
  const keys = Array.from({ length: STROKES }, (_, i) => 1000 + i * keyMs);
  const selector = createFrameTargetSelector(keys, {
    offsetsMs,
    maxLagMs: 500,
    lateThresholdMs: 150,
  });
  const assumed = corrected ? origin : 0;
  const captured: number[] = []; // on the clock the policy believes in
  for (let v = 0; v <= keys[STROKES - 1] + 1000; v += frameMs) {
    const t = v + assumed;
    if (selector.wants(t)) {
      selector.markCaptured(t);
      captured.push(t);
    }
  }
  // TypingSession.findNearestFrame: nearest captured frame on the believed clock.
  const error = origin - assumed;
  const lastOffset = offsetsMs[offsetsMs.length - 1];
  const strokes = keys.map((key) => {
    const nearest = captured.reduce((best, t) => (Math.abs(t - key) < Math.abs(best - key) ? t : best));
    const own = captured.find((t) => t >= key + lastOffset) as number;
    return { judged: nearest + error - key, own: own + error - key, nearest: nearest - key, ownBelieved: own - key };
  });
  return { strokes, inferences: captured.length };
}

const cases = ORIGINS.flatMap((origin) =>
  FRAME_INTERVALS.flatMap((frameMs) => KEY_INTERVALS.map((keyMs) => ({ origin, frameMs, keyMs })))
);

describe('frame targeting policies (synthetic)', () => {
  it.each(cases)(
    'bounds at origin $origin, frame $frameMs ms, keys every $keyMs ms',
    ({ origin, frameMs, keyMs }) => {
      const check = (policy: Policy, low: number, high: number) => {
        for (const stroke of run(policy, origin, frameMs, keyMs).strokes) {
          expect(stroke.own).toBeGreaterThanOrEqual(low);
          expect(stroke.own).toBeLessThan(high);
          // The matcher only prefers a neighbour's frame when it is closer on its own clock.
          expect(Math.abs(stroke.nearest)).toBeLessThanOrEqual(Math.abs(stroke.ownBelieved));
        }
      };
      // Uncorrected: the captured frame's window moves with the origin error. Corrected: it does not.
      check('A', origin, origin + frameMs);
      check('B', 0, frameMs);
      check('C', -40, frameMs - 40);
      // Two targets 67ms apart bracket the keydown, so the match is the nearest video frame.
      for (const { judged } of run('D', origin, frameMs, keyMs).strokes) {
        expect(Math.abs(judged)).toBeLessThanOrEqual(frameMs / 2);
      }
      expect(run('D', origin, frameMs, keyMs).inferences).toBeLessThanOrEqual(
        2 * run('B', origin, frameMs, keyMs).inferences
      );
    }
  );

  it.runIf(import.meta.env.POLICY_TABLE)('prints the sweep', () => {
    const rows = (Object.keys(POLICIES) as Policy[]).flatMap((policy) =>
      LATENCIES.flatMap((latency) =>
        KEY_INTERVALS.map((keyMs) => {
          const images: number[] = [];
          let nearerNext = 0;
          let inferences = 0;
          let runs = 0;
          for (const origin of ORIGINS) {
            for (const frameMs of FRAME_INTERVALS) {
              const result = run(policy, origin, frameMs, keyMs);
              for (const { judged } of result.strokes) {
                const image = judged - latency; // hand image time relative to keydown
                images.push(image);
                if (image > keyMs / 2) nearerNext++;
              }
              inferences += result.inferences;
              runs++;
            }
          }
          images.sort((a, b) => a - b);
          return {
            policy,
            latency,
            keyMs,
            min: images[0],
            mean: Math.round(images.reduce((a, b) => a + b, 0) / images.length),
            max: images[images.length - 1],
            nearerNextPct: Math.round((1000 * nearerNext) / images.length) / 10,
            inferencesPerStroke: Math.round((100 * inferences) / (runs * STROKES)) / 100,
          };
        })
      )
    );
    console.table(rows);
  });
});
