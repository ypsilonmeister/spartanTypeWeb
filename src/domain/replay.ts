/**
 * Replays cached landmarks through the production TypingSession and aggregation.
 * Pure logic shared by the tests, scripts/replay_metrics.mjs and the app types.
 */
import { TypingSession } from './typingSession';
import { findTargetKey, getExpectedFinger } from './fingerAnalysis';
import { summarizeKeystrokes } from './keystrokeStats';
import { createValidator } from './validation';
import type { FingerName, ReplayFixture } from '../types/replay';
import type { SessionData } from '../types/session';

const SIDES = ['Left', 'Right'] as const;
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;
export const FINGER_NAMES: FingerName[] = SIDES.flatMap((side) =>
  FINGERS.map((finger): FingerName => `${side}${finger}`)
);
export const UNDETERMINED = 'undetermined';
export const UNRESOLVED = 'Unresolved';

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const validator = createValidator('replay fixture');
const { object, array, num, str, bool, numbers } = validator;
// Declared so that TypeScript narrows after a failing branch.
const fail: (field: string, expected: string) => never = validator.fail;

export function parseReplayFixture(value: unknown): ReplayFixture {
  const root = object(value, 'fixture');
  if (root.version !== 1) fail('version', '1');
  if (root.provenance !== 'synthetic' && root.provenance !== 'recorded') {
    fail('provenance', '"synthetic" or "recorded"');
  }
  str(root.description, 'description');

  validator.layout(root.layout);
  validator.homography(root.homography);
  if (root.calibrationCameraSize !== undefined) {
    numbers(root.calibrationCameraSize, ['width', 'height'], 'calibrationCameraSize');
  }
  numbers(root.frameSize, ['width', 'height'], 'frameSize');
  bool(root.isMirrored, 'isMirrored');
  if (root.videoOriginOffsetMs !== undefined) num(root.videoOriginOffsetMs, 'videoOriginOffsetMs');

  if (root.frameSource !== undefined && root.frameSource !== 'stills' && root.frameSource !== 'video') {
    fail('frameSource', '"stills" or "video"');
  }

  array(root.frames, 'frames').forEach((raw, i) => {
    const frame = object(raw, `frames[${i}]`);
    num(frame.timestamp, `frames[${i}].timestamp`);
    validator.hands(frame.hands, `frames[${i}].hands`);
  });

  const keystrokes = validator.keystrokes(root.keystrokes);

  if (root.calibrationQuality !== undefined) validator.calibrationQuality(root.calibrationQuality);
  if (root.approachFrames !== undefined) {
    const frameTimes = new Set((root.frames as { timestamp: number }[]).map((f) => f.timestamp));
    const seen = new Set<unknown>();
    array(root.approachFrames, 'approachFrames').forEach((raw, i) => {
      const field = `approachFrames[${i}]`;
      const approach = object(raw, field);
      const index = approach.keystrokeIndex;
      if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= keystrokes.length) {
        fail(`${field}.keystrokeIndex`, 'the index of a keystroke');
      }
      if (seen.has(index)) fail(`${field}.keystrokeIndex`, 'unique');
      seen.add(index);
      num(approach.timestamp, `${field}.timestamp`);
      num(approach.pressTimestamp, `${field}.pressTimestamp`);
      if (!frameTimes.has(approach.pressTimestamp as number)) {
        fail(`${field}.pressTimestamp`, 'the timestamp of a frame');
      }
      if ((approach.timestamp as number) >= (approach.pressTimestamp as number)) {
        fail(`${field}.timestamp`, 'earlier than pressTimestamp');
      }
      validator.hands(approach.hands, `${field}.hands`);
    });
  }

  if (root.labels !== null) {
    const labels = array(root.labels, 'labels');
    labels.forEach((label, i) => {
      if (!FINGER_NAMES.includes(label as FingerName)) fail(`labels[${i}]`, 'a finger name');
    });
    if (labels.length !== keystrokes.length) {
      fail('labels', `one per keystroke (${labels.length} labels, ${keystrokes.length} keystrokes)`);
    }
  }

  return value as ReplayFixture;
}

// ---------------------------------------------------------------------------
// Replay and labelling
// ---------------------------------------------------------------------------

export function replaySession(fixture: ReplayFixture): SessionData {
  const session = new TypingSession(
    fixture.layout,
    fixture.homography,
    fixture.calibrationCameraSize,
    fixture.calibrationQuality
  );
  session.startSession();
  for (const frame of fixture.frames) {
    session.processFrame(
      frame.hands,
      frame.timestamp,
      fixture.frameSize.width,
      fixture.frameSize.height,
      fixture.isMirrored
    );
  }
  for (const approach of fixture.approachFrames ?? []) {
    const press = fixture.frames.find((f) => f.timestamp === approach.pressTimestamp);
    if (!press) continue;
    session.recordApproach({
      ...approach,
      pressHands: press.hands,
      canvasWidth: fixture.frameSize.width,
      canvasHeight: fixture.frameSize.height,
      mirror: fixture.isMirrored,
    });
  }
  session.loadKeystrokes(fixture.keystrokes.map((k) => ({ ...k })));
  session.stopSession();
  return JSON.parse(session.exportSession()) as SessionData;
}

/**
 * Attaches the recording script's fingers as labels. Fails at the first position where
 * the script and the recording disagree, so one typo cannot shift every later label.
 */
export function applyLabels(fixture: ReplayFixture, plan: unknown): ReplayFixture {
  if (!Array.isArray(plan)) throw new Error('Label plan must be an array of { code, finger }');
  const length = Math.max(plan.length, fixture.keystrokes.length);
  const labels: FingerName[] = [];
  for (let i = 0; i < length; i++) {
    const planned = plan[i] as { code?: unknown; finger?: unknown } | undefined;
    const recorded = fixture.keystrokes[i];
    if (!planned || !recorded || planned.code !== recorded.code) {
      throw new Error(
        `Label plan differs from the recording at index ${i}: ` +
          `plan ${String(planned?.code ?? '(end)')}, recorded ${recorded?.code ?? '(end)'}`
      );
    }
    if (!FINGER_NAMES.includes(planned.finger as FingerName)) {
      throw new Error(`Label plan has an invalid finger at index ${i}: ${String(planned.finger)}`);
    }
    labels.push(planned.finger as FingerName);
  }
  return { ...fixture, labels };
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

export interface Ratio {
  numerator: number;
  denominator: number;
  /** null when the denominator is 0. */
  rate: number | null;
}

/** row -> column (predicted finger or "undetermined") -> count */
export type ConfusionMatrix = Record<string, Record<string, number>>;

export interface GroupCount {
  total: number;
  undetermined: number;
}

export interface ReplayMetrics {
  provenance: ReplayFixture['provenance'];
  description: string;
  keystrokes: number;
  /** The numbers the dashboard shows. */
  app: { judged: number; accuracy: number | null; avgDistance: number | null };
  /** Finger actually used x predicted finger. */
  labelMatrix: ConfusionMatrix;
  /** Expectation resolved from the layout x predicted finger. */
  expectedMatrix: ConfusionMatrix;
  undeterminedRate: Ratio;
  attributionAccuracy: Ratio;
  sensitivity: Ratio;
  falseRejectRate: Ratio;
  /** wrong-finger strokes judged correct / all wrong-finger strokes */
  falseAcceptRate: Ratio;
  /** other = no matching frame, or the key is not in the layout */
  undeterminedReasons: { outOfReach: number; ambiguous: number; other: number };
  groups: { correctFinger: GroupCount; wrongFinger: GroupCount; unresolved: GroupCount };
  unresolved: { keyNotInLayout: number; noFingerRule: number };
}

const ratio = (numerator: number, denominator: number): Ratio => ({
  numerator,
  denominator,
  rate: denominator === 0 ? null : numerator / denominator,
});

function count(target: ConfusionMatrix, row: string, column: string): void {
  const cells = (target[row] ??= {});
  cells[column] = (cells[column] ?? 0) + 1;
}

export function summarizeReplay(fixture: ReplayFixture, session: SessionData): ReplayMetrics {
  const { labels } = fixture;
  if (!labels) throw new Error('Replay fixture is unlabelled; apply labels before measuring');

  const stats = summarizeKeystrokes(session.keystrokes);
  const labelMatrix: ConfusionMatrix = {};
  const expectedMatrix: ConfusionMatrix = {};
  const groups = {
    correctFinger: { total: 0, undetermined: 0 },
    wrongFinger: { total: 0, undetermined: 0 },
    unresolved: { total: 0, undetermined: 0 },
  };
  const unresolved = { keyNotInLayout: 0, noFingerRule: 0 };
  let undetermined = 0;
  let attributed = 0;
  let wrongFlagged = 0;
  let correctFlagged = 0;
  let wrongAccepted = 0;
  const undeterminedReasons = { outOfReach: 0, ambiguous: 0, other: 0 };

  session.keystrokes.forEach((result, i) => {
    const label = labels[i];
    // From layout and code only: exportSession omits the expectation when no frame matches,
    // and lost frames must not shrink the denominators.
    const key = findTargetKey(fixture.layout, result.code);
    const rule = key ? getExpectedFinger(fixture.layout, result.code, key) : null;
    const expected = rule === null || rule === 'Unknown' ? null : [rule].flat();

    const judged = result.isCorrectFinger !== undefined;
    const column = judged ? (result.predictedFinger as string) : UNDETERMINED;
    count(labelMatrix, label, column);
    count(expectedMatrix, expected ? expected.join('|') : UNRESOLVED, column);

    if (!judged) {
      undetermined++;
      if (result.undeterminedReason === 'out-of-reach') undeterminedReasons.outOfReach++;
      else if (result.undeterminedReason === 'ambiguous') undeterminedReasons.ambiguous++;
      else undeterminedReasons.other++;
    } else if (result.predictedFinger === label) attributed++;

    let group = groups.unresolved;
    if (!expected) {
      if (key) unresolved.noFingerRule++;
      else unresolved.keyNotInLayout++;
    } else if (expected.includes(label)) {
      group = groups.correctFinger;
      if (result.isCorrectFinger === false) correctFlagged++;
    } else {
      group = groups.wrongFinger;
      if (result.isCorrectFinger === false) wrongFlagged++;
      if (result.isCorrectFinger === true) wrongAccepted++;
    }
    group.total++;
    if (!judged) group.undetermined++;
  });

  const total = session.keystrokes.length;
  return {
    provenance: fixture.provenance,
    description: fixture.description,
    keystrokes: total,
    app: { judged: stats.judged, accuracy: stats.accuracy, avgDistance: stats.avgDistance },
    labelMatrix,
    expectedMatrix,
    undeterminedRate: ratio(undetermined, total),
    attributionAccuracy: ratio(attributed, total - undetermined),
    sensitivity: ratio(wrongFlagged, groups.wrongFinger.total),
    falseRejectRate: ratio(correctFlagged, groups.correctFinger.total),
    falseAcceptRate: ratio(wrongAccepted, groups.wrongFinger.total),
    undeterminedReasons,
    groups,
    unresolved,
  };
}
