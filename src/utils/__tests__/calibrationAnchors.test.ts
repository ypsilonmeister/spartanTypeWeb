import { describe, expect, it } from 'vitest';
import { LAYOUT_PRESETS } from '../../assets/layoutTemplates';
import type { LayoutPresetId } from '../../assets/layoutTemplates';
import { parseKLE } from '../kleParser';
import { anchorId, buildStepAnchors } from '../calibrationAnchors';

const layoutOf = (id: LayoutPresetId) => parseKLE(LAYOUT_PRESETS[id].data, LAYOUT_PRESETS[id].isSplit);
const names = (id: LayoutPresetId) =>
  buildStepAnchors(layoutOf(id)).map((a) => `${a.hand[0]}:${a.finger}:${a.display}`);

describe('buildStepAnchors', () => {
  it.each(['us-standard', 'jis-standard'] as const)('keeps the four corners on %s', (id) => {
    expect(buildStepAnchors(layoutOf(id)).map((a) => a.display)).toEqual(['Q', 'Z', 'P', '/']);
  });

  it.each(['us-split', 'jis-split'] as const)('adds three anchors per hand on %s', (id) => {
    expect(names(id)).toEqual([
      'L:Pinky:Q', 'L:Pinky:Z', 'L:Index:R', 'L:Index:4', 'L:Thumb:Space',
      'R:Pinky:P', 'R:Pinky:/', 'R:Index:U', 'R:Index:7', 'R:Thumb:Space',
    ]);
    const [left, right] = buildStepAnchors(layoutOf(id)).filter((a) => a.finger === 'Thumb');
    expect(left.target!.x).toBeLessThan(right.target!.x);
    expect(anchorId(left)).not.toBe(anchorId(right));
  });

  it('uses Space / Backspace and skips digits on split-36', () => {
    expect(names('split-36')).toEqual([
      'L:Pinky:Q', 'L:Pinky:Z', 'L:Index:R', 'L:Thumb:Space',
      'R:Pinky:P', 'R:Pinky:/', 'R:Index:U', 'R:Thumb:Backspace',
    ]);
  });

  it('skips extras that a custom layout lacks, without substring matches', () => {
    const layout = parseKLE([['Q', 'F', 'J', 'P'], ['Z', 'Return', '/']], true);
    expect(buildStepAnchors(layout).map((a) => a.display)).toEqual(['Q', 'Z', 'P', '/']);
  });
});
