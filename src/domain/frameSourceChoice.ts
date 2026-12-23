/**
 * 解析に打鍵ごとの静止画を使えるか、録画動画を解析するかを決める。
 *
 * カバー率は「その静止画を要求した打鍵」の記録から数える。時刻だけから数えると、
 * 撮れなかった打鍵に次の打鍵の静止画が割り当たり、速い打鍵ほど欠落が見えなくなる。
 */
import { DEFAULT_FRAME_TARGET_OPTIONS } from './frameTargetSelector';
import type { FrameSourceKind, KeystrokeStills } from '../types/session';

/** 静止画を使うのに必要な、自分の静止画がある打鍵の割合。 */
export const MIN_STILL_COVERAGE = 0.98;

interface Timed {
  timestamp: number;
}

/**
 * 自分の静止画が無い打鍵の数。静止画が打鍵より lateThresholdMs を超えて遅いものも数える。
 * `unreadable` は復号できなかった静止画の timestampMs。
 */
export function countUncoveredKeystrokes(
  keystrokes: readonly Timed[],
  stills: KeystrokeStills,
  unreadable: ReadonlySet<number> = new Set()
): number {
  const covered = new Set<number>();
  for (const still of stills.items) {
    if (unreadable.has(still.timestampMs)) continue;
    for (const index of still.keystrokeIndices) {
      const keystroke = keystrokes[index];
      if (
        keystroke &&
        still.timestampMs - keystroke.timestamp <= DEFAULT_FRAME_TARGET_OPTIONS.lateThresholdMs
      ) {
        covered.add(index);
      }
    }
  }
  return keystrokes.length - covered.size;
}

export function chooseFrameSource(
  keystrokes: readonly Timed[],
  stills: KeystrokeStills | undefined,
  unreadable?: ReadonlySet<number>
): FrameSourceKind {
  if (!stills || keystrokes.length === 0) return 'video';
  const covered = keystrokes.length - countUncoveredKeystrokes(keystrokes, stills, unreadable);
  return covered / keystrokes.length >= MIN_STILL_COVERAGE ? 'stills' : 'video';
}
