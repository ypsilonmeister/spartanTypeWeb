import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LanguageContext } from '../../../i18n/languageContext';
import { translations } from '../../../i18n/translations';
import type {
  CompatibilityIssueId,
  CompatibilityReport,
} from '../../../domain/browserCompatibility';
import { CompatibilityNotice } from '../CompatibilityNotice';

type Props = Parameters<typeof CompatibilityNotice>[0];

const LIMITED: CompatibilityReport = {
  level: 'limited',
  issues: [{ id: 'no-video-frame-callback', severity: 'limitation' }],
};
const BLOCKED: CompatibilityReport = {
  level: 'blocked',
  issues: [{ id: 'no-worker', severity: 'blocker' }],
};

function render(overrides: Partial<Props> = {}) {
  const props: Props = {
    report: LIMITED,
    continued: false,
    dismissed: false,
    showBlockedPanel: true,
    onContinue: vi.fn(),
    onDismiss: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ lang: 'en', setLang: vi.fn(), t: (key) => key }}>
      <CompatibilityNotice {...props} />
    </LanguageContext.Provider>
  );
}

describe('CompatibilityNotice', () => {
  it('renders nothing when supported', () => {
    expect(render({ report: { level: 'supported', issues: [] } })).toBe('');
  });

  it('shows a dismissible status notice when limited', () => {
    const html = render();
    expect(html).toContain('role="status"');
    expect(html).toContain('compat.issue.no-video-frame-callback');
    expect(html).toContain('compat.dismiss');
    expect(render({ dismissed: true })).toBe('');
  });

  it('shows an alert with a continue button when blocked', () => {
    const html = render({ report: BLOCKED });
    expect(html).toContain('role="alert"');
    expect(html).toContain('compat.issue.no-worker');
    expect(html).toContain('compat.continue');
  });

  it('collapses to a notice that still lists blockers after continuing', () => {
    const html = render({ report: BLOCKED, continued: true });
    expect(html).toContain('role="status"');
    expect(html).toContain('compat.issue.no-worker');
    expect(html).not.toContain('compat.continue');
    expect(render({ report: BLOCKED, continued: true, dismissed: true })).toBe('');
  });

  it('stays out of the way of the Dashboard while blocked', () => {
    expect(render({ report: BLOCKED, showBlockedPanel: false })).toBe('');
  });
});

describe('compatibility translations', () => {
  // A Record so that adding an id without listing it here fails the type check.
  const ids: Record<CompatibilityIssueId, true> = {
    'insecure-context': true,
    'no-camera-source': true,
    'no-local-camera': true,
    'no-phone-camera': true,
    'no-worker': true,
    'no-webassembly': true,
    'no-image-bitmap': true,
    'no-recording': true,
    'unconfirmed-recording-format': true,
    'no-gpu': true,
    'no-video-frame-callback': true,
  };

  it.each(['en', 'ja'] as const)('has %s text for every issue and control', (lang) => {
    const keys = [
      ...Object.keys(ids).map((id) => `compat.issue.${id}`),
      'compat.blockedTitle',
      'compat.blockedNote',
      'compat.limitedTitle',
      'compat.continue',
      'compat.dismiss',
    ];
    for (const key of keys) expect(translations[lang][key], key).toBeTruthy();
  });
});
