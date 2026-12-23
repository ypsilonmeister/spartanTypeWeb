import { describe, expect, it } from 'vitest';
import { TypingSession } from '../typingSession';
import { parseKLE } from '../../utils/kleParser';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import type { HandData, SessionData } from '../../types/session';

const layout = parseKLE(LAYOUT_PRESETS['us-standard'].data, LAYOUT_PRESETS['us-standard'].isSplit);
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** 手首 + 5 指先だけを持つ手。座標は正規化 (0..1)。 */
function handAt(baseX: number, baseY: number): HandData {
  const landmarks = Array.from({ length: 21 }, () => ({ x: baseX, y: baseY, z: 0 }));
  landmarks[4] = { x: baseX + 0.01, y: baseY, z: 0 };
  landmarks[8] = { x: baseX + 0.02, y: baseY, z: 0 };
  landmarks[12] = { x: baseX + 0.03, y: baseY, z: 0 };
  landmarks[16] = { x: baseX + 0.04, y: baseY, z: 0 };
  landmarks[20] = { x: baseX + 0.05, y: baseY, z: 0 };
  return { landmarks, handedness: 'Left' };
}

describe('TypingSession.mapHandsToTips', () => {
  it('is unaffected by a same-aspect resolution change, so no warning is needed', () => {
    const session = new TypingSession(layout, identity, { width: 1280, height: 720 });
    const hands = [handAt(0.1, 0.5), handAt(0.7, 0.4)];

    expect(session.mapHandsToTips(hands, 640, 360)).toEqual(session.mapHandsToTips(hands, 1280, 720));
  });

  it('maps fingertips through the homography without recording anything', () => {
    const session = new TypingSession(layout, identity);
    session.startSession();

    const { mappedTips, uiPointers } = session.mapHandsToTips([handAt(0.1, 0.5)], 1000, 500, false);

    // 単一の手は画面左半分にあるので Left。identity なので画素座標がそのまま出る
    // (0.1 + 0.02 は 2 進では 0.12000000000000001 なので近似比較)。
    expect(mappedTips.LeftIndex.x).toBeCloseTo(120, 6);
    expect(mappedTips.LeftIndex.y).toBeCloseTo(250, 6);
    expect(mappedTips.LeftPinky.x).toBeCloseTo(150, 6);
    expect(mappedTips.LeftPinky.y).toBeCloseTo(250, 6);
    expect(uiPointers).toHaveLength(1);
    expect(uiPointers[0].x).toBeCloseTo(120, 6);
    expect(uiPointers[0].y).toBeCloseTo(250, 6);
    expect(session.getFrames()).toHaveLength(0);
  });

  it('processFrame records exactly what mapHandsToTips computes', () => {
    const session = new TypingSession(layout, identity);
    session.startSession();
    const hands = [handAt(0.1, 0.5), handAt(0.7, 0.4)];

    const expected = session.mapHandsToTips(hands, 1000, 500, true);
    const pointers = session.processFrame(hands, 1234, 1000, 500, true);

    expect(pointers).toEqual(expected.uiPointers);
    expect(session.getFrames()).toEqual([{ timestamp: 1234, mappedTips: expected.mappedTips }]);
    // 鏡像では 0.7 の手が画面左 → Left、0.1 の手が Right
    expect(Object.keys(expected.mappedTips).sort()).toEqual([
      'LeftIndex', 'LeftMiddle', 'LeftPinky', 'LeftRing', 'LeftThumb',
      'RightIndex', 'RightMiddle', 'RightPinky', 'RightRing', 'RightThumb',
    ]);
  });
});

describe('TypingSession.exportSession with tagged frames', () => {
  const record = (keystrokeIndex?: number) => {
    const session = new TypingSession(layout, identity);
    session.startSession();
    session.recordKeystroke('a', 'KeyA', 1000);
    session.recordKeystroke('s', 'KeyS', 1100);
    session.processFrame([handAt(0.2, 0.25)], 1000, 10, 10, false, keystrokeIndex);
    return JSON.parse(session.exportSession()) as SessionData;
  };

  it('leaves a skipped keystroke unjudged even next to another key frame', () => {
    const { keystrokes, frames } = record(0);
    // この手は指が密集していて判定は unknown になりうる。ここで見るのは対応付けだけ。
    expect(keystrokes[0].predictedFinger).toBeDefined();
    expect(keystrokes[1].predictedFinger).toBeUndefined();
    expect(frames[0].keystrokeIndex).toBe(0);
  });

  it('keeps the nearest-frame rule and frame shape without tags', () => {
    const { keystrokes, frames } = record();
    expect(keystrokes[1].predictedFinger).toBeDefined();
    expect(Object.keys(frames[0])).toEqual(['timestamp', 'mappedTips']);
  });
});
