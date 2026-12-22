/**
 * Replays cached landmarks through the production TypingSession and aggregation.
 * Pure logic shared by the tests, scripts/replay_metrics.mjs and the app types.
 */
import { TypingSession } from './typingSession';
import { findTargetKey, getExpectedFinger } from './fingerAnalysis';
import { summarizeKeystrokes } from './keystrokeStats';
import type { CalibrationHomography } from '../types/calibration';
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

function fail(field: string, expected: string): never {
  throw new Error(`Invalid replay fixture: ${field} must be ${expected}`);
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(field, 'an object');
  return value as Record<string, unknown>;
}

function array(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) fail(field, 'an array');
  return value;
}

function num(value: unknown, field: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(field, 'a finite number');
}

function str(value: unknown, field: string): void {
  if (typeof value !== 'string') fail(field, 'a string');
}

function bool(value: unknown, field: string): void {
  if (typeof value !== 'boolean') fail(field, 'a boolean');
}

function numbers(value: unknown, names: string[], field: string): void {
  const record = object(value, field);
  for (const name of names) num(record[name], `${field}.${name}`);
}

function matrix(value: unknown, field: string): void {
  const values = array(value, field);
  if (values.length !== 9) fail(field, 'an array of 9 numbers');
  values.forEach((v, i) => num(v, `${field}[${i}]`));
}

function homography(value: unknown): CalibrationHomography {
  if (Array.isArray(value)) {
    matrix(value, 'homography');
  } else {
    const split = object(value, 'homography');
    if (split.isSplit !== true) fail('homography.isSplit', 'true');
    matrix(split.left, 'homography.left');
    matrix(split.right, 'homography.right');
  }
  return value as CalibrationHomography;
}

export function parseReplayFixture(value: unknown): ReplayFixture {
  const root = object(value, 'fixture');
  if (root.version !== 1) fail('version', '1');
  if (root.provenance !== 'synthetic' && root.provenance !== 'recorded') {
    fail('provenance', '"synthetic" or "recorded"');
  }
  str(root.description, 'description');

  const layout = object(root.layout, 'layout');
  numbers(layout, ['width', 'height'], 'layout');
  if (layout.isSplit !== undefined) bool(layout.isSplit, 'layout.isSplit');
  array(layout.keys, 'layout.keys').forEach((key, i) => {
    numbers(key, ['x', 'y', 'w', 'h'], `layout.keys[${i}]`);
    const { label, code } = key as Record<string, unknown>;
    str(label, `layout.keys[${i}].label`);
    // An empty code would match nothing and also switch off the legend fallback.
    if (code !== undefined && (typeof code !== 'string' || code === '')) {
      fail(`layout.keys[${i}].code`, 'a non-empty string');
    }
  });

  homography(root.homography);
  if (root.calibrationCameraSize !== undefined) {
    numbers(root.calibrationCameraSize, ['width', 'height'], 'calibrationCameraSize');
  }
  numbers(root.frameSize, ['width', 'height'], 'frameSize');
  bool(root.isMirrored, 'isMirrored');
  if (root.videoOriginOffsetMs !== undefined) num(root.videoOriginOffsetMs, 'videoOriginOffsetMs');

  array(root.frames, 'frames').forEach((raw, i) => {
    const frame = object(raw, `frames[${i}]`);
    num(frame.timestamp, `frames[${i}].timestamp`);
    array(frame.hands, `frames[${i}].hands`).forEach((rawHand, h) => {
      const field = `frames[${i}].hands[${h}]`;
      const hand = object(rawHand, field);
      if (hand.handedness !== 'Left' && hand.handedness !== 'Right') {
        fail(`${field}.handedness`, '"Left" or "Right"');
      }
      array(hand.landmarks, `${field}.landmarks`).forEach((point, p) => {
        numbers(point, ['x', 'y', 'z'], `${field}.landmarks[${p}]`);
      });
    });
  });

  const keystrokes = array(root.keystrokes, 'keystrokes');
  keystrokes.forEach((raw, i) => {
    const keystroke = object(raw, `keystrokes[${i}]`);
    num(keystroke.timestamp, `keystrokes[${i}].timestamp`);
    str(keystroke.key, `keystrokes[${i}].key`);
    str(keystroke.code, `keystrokes[${i}].code`);
  });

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
  const session = new TypingSession(fixture.layout, fixture.homography, fixture.calibrationCameraSize);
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

    if (!judged) undetermined++;
    else if (result.predictedFinger === label) attributed++;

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
    groups,
    unresolved,
  };
}
