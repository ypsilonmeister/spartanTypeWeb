import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScoreSummary } from '../ScoreSummary';
import { KeyboardHeatmap } from '../KeyboardHeatmap';
import { HabitAnalyzer } from '../HabitAnalyzer';
import { summarizeKeystrokes } from '../../../domain/keystrokeStats';
import type { KeyboardLayout } from '../../../types/kle';
import type { KeystrokeLog } from '../../../types/session';

vi.mock('../../../hooks/useLanguage', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));

const layout: KeyboardLayout = { width: 2, height: 1, keys: [{ x: 0, y: 0, w: 1, h: 1, label: 'A' }] };
const stroke = (isCorrectFinger?: boolean): KeystrokeLog => ({
  timestamp: 0,
  key: 'a',
  code: 'KeyA',
  isCorrectFinger,
  distanceU: isCorrectFinger === undefined ? undefined : 0.5,
});

const render = (keystrokes: KeystrokeLog[]) => {
  const stats = summarizeKeystrokes(keystrokes);
  return renderToStaticMarkup(
    <>
      <ScoreSummary stats={stats} />
      <KeyboardHeatmap layout={layout} byCode={stats.byCode} />
    </>
  );
};

describe('ScoreSummary and KeyboardHeatmap', () => {
  it('shows unknown-only sessions without a 0% accuracy or error rate', () => {
    const html = render([stroke(), stroke()]);
    expect(html).toContain('analysis.unknown');
    expect(html).toContain('0/2');
    expect(html).toContain('?2');
    expect(html).not.toContain('%</div>');
  });

  it('excludes unknown strokes from mixed accuracy and error rate', () => {
    const html = render([stroke(true), stroke(false), stroke()]);
    expect(html).toContain('50.0%');
    expect(html).toContain('2/3');
    expect(html).toContain('0.50 U');
    expect(html).toContain('>50%</div>');
    expect(html).toContain('?1');
  });
});

describe('HabitAnalyzer thresholds', () => {
  it.each([
    ['Left Pinky Avoidance', 'LeftPinky', 'LeftRing', 3],
    ['Right Pinky Avoidance', 'RightPinky', 'RightRing', 3],
    ['Index Overreach', 'LeftMiddle', 'LeftIndex', 5],
    ['Thumb Misuse', 'LeftThumb', 'LeftMiddle', 2],
  ])('labels %s only above its threshold', (label, expectedFinger, predictedFinger, threshold) => {
    const habits = (count: number) =>
      renderToStaticMarkup(
        <HabitAnalyzer
          wrongKeystrokes={Array.from({ length: count }, () => ({
            ...stroke(false),
            expectedFinger,
            predictedFinger,
          }))}
        />
      );
    expect(habits(threshold)).not.toContain(label);
    expect(habits(threshold + 1)).toContain(label);
  });
});
