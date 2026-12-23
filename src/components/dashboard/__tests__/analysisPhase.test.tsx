import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalysisStatusView } from '../AnalysisStatusView';
import {
  analysisRunReducer,
  INITIAL_RUN_STATE,
  resolveAnalysisScreen,
  type AnalysisScreen,
} from '../analysisPhaseState';

vi.mock('../../../hooks/useLanguage', () => ({ useLanguage: () => ({ t: (key: string) => key }) }));

const render = (screen: AnalysisScreen, etaSeconds: number | null = null) =>
  renderToStaticMarkup(
    <AnalysisStatusView
      screen={screen}
      status="analyzing"
      progress={40}
      etaSeconds={etaSeconds}
      failure={screen === 'failed' ? { source: 'video', detail: 'code 4' } : null}
      saveFailure={null}
      onCancel={() => {}}
      onRetry={() => {}}
      onStartAgain={() => {}}
      onSave={() => {}}
      onDiscard={() => {}}
    />
  );
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('analysis screen', () => {
  it.each([
    ['loading', 'analysis.loadingModel', ['analysis.cancel']],
    ['slow', 'analysis.slow', ['analysis.retry', 'analysis.save', 'analysis.cancel']],
    ['analyzing', 'analysis.status.analyzing', ['analysis.cancel']],
    ['cancelled', 'analysis.cancelled', ['analysis.startAgain', 'analysis.save', 'analysis.discard']],
    ['failed', 'analysis.videoFailed', ['analysis.retry', 'analysis.save', 'analysis.discard']],
  ] as const)('%s shows its message and actions', (screen, message, actions) => {
    const html = render(screen);
    expect(html).toContain(message);
    expect(buttons(html)).toEqual(actions);
  });

  it('shows the bar, percent and ETA only while analysing', () => {
    expect(render('analyzing')).toContain('aria-valuenow="40"');
    expect(render('analyzing')).toContain('analysis.etaEstimating');
    expect(render('analyzing', 45)).toContain('analysis.etaSeconds');
    expect(render('analyzing', 90)).toContain('analysis.etaMinutes');
    expect(render('cancelled')).not.toContain('progressbar');
  });

  it('keeps the progress bar but drops the ETA while paused', () => {
    const html = renderToStaticMarkup(
      <AnalysisStatusView
        screen="analyzing"
        status="paused"
        progress={40}
        etaSeconds={45}
        failure={null}
        saveFailure={null}
        onCancel={() => {}}
        onRetry={() => {}}
        onStartAgain={() => {}}
        onSave={() => {}}
        onDiscard={() => {}}
      />
    );
    expect(html).toContain('analysis.status.paused');
    expect(html).toContain('progressbar');
    expect(html).not.toContain('analysis.eta');
  });

  it('announces failures with their detail', () => {
    expect(render('failed')).toMatch(/role="alert".*code 4/);
  });

  it('orders cancelled, failed, loading and analysing', () => {
    const broken = { isReady: false, isSlow: true, error: 'x' };
    expect(resolveAnalysisScreen('cancelled', broken)).toBe('cancelled');
    expect(resolveAnalysisScreen('running', broken)).toBe('failed');
    expect(resolveAnalysisScreen('failed', { isReady: true, isSlow: false, error: null })).toBe('failed');
    expect(resolveAnalysisScreen('running', { ...broken, error: null })).toBe('slow');
    expect(resolveAnalysisScreen('running', { isReady: false, isSlow: false, error: null })).toBe('loading');
    expect(resolveAnalysisScreen('running', { isReady: true, isSlow: false, error: null })).toBe('analyzing');
  });
});

describe('analysis run state', () => {
  it('rounds the ETA up to 5 s and skips invisible changes', () => {
    const state = analysisRunReducer(INITIAL_RUN_STATE, {
      type: 'progress',
      update: { progress: 40.2, remainingMs: 11_000 },
    });
    expect(state).toMatchObject({ progress: 40, etaSeconds: 15 });
    expect(analysisRunReducer(state, { type: 'progress', update: { progress: 40.9, remainingMs: 14_000 } })).toBe(state);
  });

  it('clears the old progress and failure on a restart', () => {
    let state = analysisRunReducer(INITIAL_RUN_STATE, {
      type: 'progress',
      update: { progress: 80, status: 'analyzing', remainingMs: 5000 },
    });
    state = analysisRunReducer(state, { type: 'failed', message: 'boom' });
    expect(analysisRunReducer(state, { type: 'restarted' })).toEqual(INITIAL_RUN_STATE);
  });
});
