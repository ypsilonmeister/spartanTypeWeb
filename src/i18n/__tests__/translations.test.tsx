import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { translations } from '../translations';
import { DashboardScreen } from '../../components/dashboard/DashboardScreen';
import { parseKLE } from '../../utils/kleParser';
import { US_60_STANDARD_DATA } from '../../assets/layoutTemplates';
import type { SessionData, UnanalyzedSessionData } from '../../types/session';

vi.mock('../../hooks/useLanguage', async () => {
  const { translations } = await import('../translations');
  const t = (key: string, vars: Record<string, string | number> = {}) =>
    Object.entries(vars).reduce(
      (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
      translations.ja[key] ?? `MISSING:${key}`
    );
  return { useLanguage: () => ({ t }) };
});

const sources = import.meta.glob('../../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const vars = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

describe('translations', () => {
  it('has the same keys and variables in en and ja', () => {
    expect(Object.keys(translations.ja).sort()).toEqual(Object.keys(translations.en).sort());
    for (const [key, text] of Object.entries(translations.en)) {
      expect(vars(translations.ja[key]), key).toEqual(vars(text));
    }
  });

  it('defines every literal t() key', () => {
    const used = Object.entries(sources)
      .filter(([path]) => !path.includes('__tests__'))
      .flatMap(([, code]) => [...code.matchAll(/(?<![\w.])t\('([^']+)'/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(50);
    expect(used.filter((key) => !(key in translations.en))).toEqual([]);
  });
});

describe('dashboard in Japanese', () => {
  const layout = parseKLE(US_60_STANDARD_DATA);
  const render = (analyzed: SessionData | null, unanalyzed: UnanalyzedSessionData | null = null) => {
    vi.stubGlobal('window', { location: { search: '' } });
    const html = renderToStaticMarkup(
      <DashboardScreen
        layout={layout}
        initialAnalyzedData={analyzed}
        initialUnanalyzedData={unanalyzed}
        onAnalysisComplete={() => {}}
        onSessionLoaded={() => {}}
        onPendingSessionLoaded={() => {}}
        onDiscardSession={() => {}}
      />
    );
    vi.unstubAllGlobals();
    return html;
  };
  const oldEnglish = [
    'Session Analysis Dashboard', 'Export Session', 'Export Recording', 'Load Session', 'Upload a recorded',
    'Basic Scores', 'Touch Typing Accuracy', 'Avg Finger Offset', 'Identified Habits', 'Excellent',
    'Pinky Avoidance', 'times)', 'Finger Accuracy Tree', 'Error Heatmap', 'Post-Session Analysis',
    'Preparing', 'MISSING:',
  ];
  const stroke = {
    timestamp: 0, key: 'a', code: 'KeyA',
    expectedFinger: 'LeftPinky', predictedFinger: 'LeftRing', isCorrectFinger: false,
  };

  it.each([
    ['empty', () => render(null)],
    ['results', () => render({ frames: [], keystrokes: Array(4).fill(stroke) } as unknown as SessionData)],
    ['no habits', () => render({ frames: [], keystrokes: [] } as unknown as SessionData)],
    ['analysis', () => render(null, {
      blob: new Blob(['v']), keystrokes: [], homography: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    })],
  ])('has no English UI text: %s', (_, html) => {
    const markup = html();
    for (const text of oldEnglish) expect(markup).not.toContain(text);
  });
});
