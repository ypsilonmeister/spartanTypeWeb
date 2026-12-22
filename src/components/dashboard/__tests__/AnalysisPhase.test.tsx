import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LanguageContext } from '../../../i18n/languageContext';
import type { UnanalyzedSessionData } from '../../../types/session';
import type { KeyboardLayout } from '../../../types/kle';

const { useWorker } = vi.hoisted(() => ({ useWorker: vi.fn() }));
vi.mock('../../../hooks/useWorker', () => ({ useWorker }));

import { AnalysisPhase } from '../AnalysisPhase';

function render(workerError: string | null) {
  useWorker.mockReturnValue({
    worker: null,
    isWorkerReady: false,
    workerError,
    delegate: null,
    retry: vi.fn(),
  });
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ lang: 'en', setLang: vi.fn(), t: (key) => key }}>
      <AnalysisPhase
        unanalyzedData={{ blob: new Blob(['x']) } as UnanalyzedSessionData}
        layout={{} as KeyboardLayout}
        onAnalysisComplete={vi.fn()}
      />
    </LanguageContext.Provider>
  );
}

describe('AnalysisPhase', () => {
  it('replaces the status and progress bar with an alert and Retry', () => {
    const html = render('boom');
    expect(html).toContain('role="alert"');
    expect(html).toContain('boom');
    expect(html).toContain('worker.retry');
    expect(html).not.toContain('Preparing video');
    expect(html).not.toContain('analysis-progress');
    expect(html).toContain('<video');
  });

  it('shows progress while there is no error', () => {
    const html = render(null);
    expect(html).toContain('Preparing video');
    expect(html).not.toContain('role="alert"');
  });
});
