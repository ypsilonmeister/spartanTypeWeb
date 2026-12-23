import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScoreSummary } from '../ScoreSummary';
import { AnalysisCoverageNotice } from '../AnalysisCoverageNotice';
import { KeyboardHeatmap } from '../KeyboardHeatmap';
import { HabitAnalyzer } from '../HabitAnalyzer';
import { LAYOUT_PRESETS } from '../../../assets/layoutTemplates';
import { parseKLE } from '../../../utils/kleParser';
import { summarizeKeystrokes } from '../../../domain/keystrokeStats';
import type { KeyboardLayout } from '../../../types/kle';
import type { AnalysisCoverage, KeystrokeLog } from '../../../types/session';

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
    ['dashboard.habit.leftPinky.name', 'LeftPinky', 'LeftRing', 3],
    ['dashboard.habit.rightPinky.name', 'RightPinky', 'RightRing', 3],
    ['dashboard.habit.indexOverreach.name', 'LeftMiddle', 'LeftIndex', 5],
    ['dashboard.habit.thumbMisuse.name', 'LeftThumb', 'LeftMiddle', 2],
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

describe('KeyboardHeatmap on the JIS preset', () => {
  const { data, codes, isSplit } = LAYOUT_PRESETS['jis-standard'];
  const jis = parseKLE(data, isSplit, codes);

  /** Legend of every key that carries an error rate, in layout order. */
  const marked = (code: string) => {
    const stats = summarizeKeystrokes([{ ...stroke(false), code }]);
    const html = renderToStaticMarkup(<KeyboardHeatmap layout={jis} byCode={stats.byCode} />);
    return [...html.matchAll(/heatmap-key-label">([^<]*)<\/div><div class="heatmap-key-stat/g)].map((m) => m[1]);
  };

  it('marks @ and not [ for BracketLeft', () => {
    expect(marked('BracketLeft')).toEqual(['@']);
  });

  it('marks only one Shift for ShiftLeft', () => {
    expect(marked('ShiftLeft')).toEqual(['Shift']);
  });
});

describe('AnalysisCoverageNotice', () => {
  const notice = (processedKeystrokes: unknown, totalKeystrokes: unknown) =>
    renderToStaticMarkup(
      <AnalysisCoverageNotice
        coverage={{ processedKeystrokes, totalKeystrokes } as AnalysisCoverage}
      />
    );

  it('is subdued when every keystroke was processed', () => {
    const html = notice(3, 3);
    expect(html).toContain('dashboard.coverage<');
    expect(html).not.toContain('role="status"');
  });

  it.each([2, 0])('announces a partial result (%d of 3)', (processed) => {
    expect(notice(processed, 3)).toMatch(/is-partial" role="status">dashboard\.coveragePartial/);
  });

  it.each([[0, 0], [-1, 3], [1, -3], [Number.NaN, 3], ['1', 3], [1.5, 3], [4, 3]])(
    'renders nothing for %s of %s',
    (processed, total) => {
      expect(notice(processed, total)).toBe('');
    }
  );
});
