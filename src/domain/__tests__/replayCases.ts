/**
 * Hand-countable replay fixtures: identity homography and a 128px frame, so a landmark at
 * X / 128 lands exactly on layout coordinate X.
 */
import { parseKLE } from '../../utils/kleParser';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import type { KeyboardLayout } from '../../types/kle';
import type { FingerName, ReplayFixture, ReplayFrame } from '../../types/replay';
import type { HandData, HandSide } from '../../types/session';

const SIZE = 128;
const TIP_INDEX = { Thumb: 4, Index: 8, Middle: 12, Ring: 16, Pinky: 20 } as const;

export const usLayout = parseKLE(LAYOUT_PRESETS['us-standard'].data);
export const layoutWithDel: KeyboardLayout = {
  ...usLayout,
  width: 17,
  keys: [...usLayout.keys, { x: 16, y: 0, w: 1, h: 1, label: 'Del' }],
};

/** One hand with a single fingertip at a layout position; every other point is far away. */
export function hand(finger: FingerName, x: number, y: number): HandData {
  const side: HandSide = finger.startsWith('Left') ? 'Left' : 'Right';
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.9, z: 0 }));
  // The wrist only decides the side.
  landmarks[0] = { x: side === 'Left' ? 0.1 : 0.9, y: 0.9, z: 0 };
  landmarks[TIP_INDEX[finger.slice(side.length) as keyof typeof TIP_INDEX]] = {
    x: x / SIZE,
    y: y / SIZE,
    z: 0,
  };
  return { landmarks, handedness: side };
}

export interface Stroke {
  code: string;
  label: FingerName;
  /** Omitted = no frame within 500ms of the keystroke. */
  hands?: HandData[];
}

export function buildFixture(strokes: Stroke[], layout: KeyboardLayout = usLayout): ReplayFixture {
  const frames: ReplayFrame[] = [];
  strokes.forEach((s, i) => {
    if (s.hands) frames.push({ timestamp: 1000 * (i + 1), hands: s.hands });
  });
  return {
    version: 1,
    provenance: 'synthetic',
    description: 'hand-counted case',
    layout,
    homography: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    frameSize: { width: SIZE, height: SIZE },
    isMirrored: false,
    frames,
    keystrokes: strokes.map((s, i) => ({ timestamp: 1000 * (i + 1), key: s.code, code: s.code })),
    labels: strokes.map((s) => s.label),
  };
}

/** KeyA centre on us-standard. */
export const A = { x: 2.25, y: 2.5 };

export const HAND_COUNTED = {
  wrongFingerLostFrame: buildFixture([
    { code: 'KeyA', label: 'LeftIndex', hands: [hand('LeftIndex', A.x, A.y)] },
    { code: 'KeyA', label: 'LeftIndex' },
  ]),
  correctFingerLostFrame: buildFixture([
    { code: 'KeyA', label: 'LeftPinky', hands: [hand('LeftPinky', A.x, A.y)] },
    { code: 'KeyA', label: 'LeftPinky' },
  ]),
  keyNotInLayout: buildFixture([
    { code: 'F13', label: 'LeftPinky', hands: [hand('LeftPinky', A.x, A.y)] },
  ]),
  noFingerRule: buildFixture(
    [{ code: 'Delete', label: 'RightPinky', hands: [hand('RightPinky', 16.5, 0.5)] }],
    layoutWithDel
  ),
};

const NA = { numerator: 0, denominator: 0, rate: null };
const none = { total: 0, undetermined: 0 };

export const HAND_COUNTED_EXPECTED = {
  wrongFingerLostFrame: {
    sensitivity: { numerator: 1, denominator: 2, rate: 0.5 },
    falseRejectRate: NA,
    groups: { wrongFinger: { total: 2, undetermined: 1 }, correctFinger: none, unresolved: none },
    unresolved: { keyNotInLayout: 0, noFingerRule: 0 },
    expectedMatrix: { LeftPinky: { LeftIndex: 1, undetermined: 1 } },
  },
  correctFingerLostFrame: {
    sensitivity: NA,
    falseRejectRate: { numerator: 0, denominator: 2, rate: 0 },
    groups: { wrongFinger: none, correctFinger: { total: 2, undetermined: 1 }, unresolved: none },
    unresolved: { keyNotInLayout: 0, noFingerRule: 0 },
    expectedMatrix: { LeftPinky: { LeftPinky: 1, undetermined: 1 } },
  },
  keyNotInLayout: {
    sensitivity: NA,
    falseRejectRate: NA,
    groups: { wrongFinger: none, correctFinger: none, unresolved: { total: 1, undetermined: 1 } },
    unresolved: { keyNotInLayout: 1, noFingerRule: 0 },
    expectedMatrix: { Unresolved: { undetermined: 1 } },
  },
  noFingerRule: {
    sensitivity: NA,
    falseRejectRate: NA,
    groups: { wrongFinger: none, correctFinger: none, unresolved: { total: 1, undetermined: 0 } },
    unresolved: { keyNotInLayout: 0, noFingerRule: 1 },
    expectedMatrix: { Unresolved: { RightPinky: 1 } },
  },
};
