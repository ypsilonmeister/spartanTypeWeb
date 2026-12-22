import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LanguageContext } from '../../../i18n/languageContext';
import { translations } from '../../../i18n/translations';
import type { CalibrationAssessment } from '../../../domain/calibrationQuality';
import { CalibrationInteractionPanel } from '../CalibrationInteractionPanel';

type Props = Parameters<typeof CalibrationInteractionPanel>[0];

const assessment = (passed: boolean): CalibrationAssessment => ({
  worst: {
    anchor: { searchLabel: '4', hand: 'Left', finger: 'Index', display: '4', target: { x: 1, y: 1 } },
    camera: { x: 0, y: 0 },
    spreadU: 0,
    sampleCount: 10,
  },
  quality: {
    version: 1,
    thresholdU: 0.3,
    maxResidualU: passed ? 0.1 : 0.5,
    rmsResidualU: 0.05,
    passed,
    manuallyAdjusted: false,
    anchors: [{ key: '4', hand: 'Left', finger: 'Index', residualU: passed ? 0.1 : 0.5, spreadU: 0, sampleCount: 10 }],
  },
});

function render(overrides: Partial<Props>) {
  const props: Props = {
    phase: 'complete',
    presetId: 'us-split',
    uploadedData: null,
    uploadedIsSplit: false,
    cornerStep: 0,
    cornerAnchorsLength: 10,
    currentCorner: undefined,
    cornerInstruction: '',
    captureStatus: { stage: 'idle' },
    assessment: null,
    onRecapture: vi.fn(),
    onPresetChange: vi.fn(),
    onUploadedIsSplitChange: vi.fn(),
    onFileUpload: vi.fn(),
    onStartCalibration: vi.fn(),
    onCaptureHome: vi.fn(),
    onCaptureCorner: vi.fn(),
    onComplete: vi.fn(),
    onReset: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ lang: 'en', setLang: vi.fn(), t: (key) => key }}>
      <CalibrationInteractionPanel {...props} />
    </LanguageContext.Provider>
  );
}

describe('CalibrationInteractionPanel', () => {
  it('shows the countdown and disables the capture button', () => {
    const html = render({ phase: 'home', captureStatus: { stage: 'countdown', secondsLeft: 2 } });
    expect(html).toContain('<span class="calibration-countdown">2</span>');
    expect(html).toContain('<button disabled=""');
  });

  it('offers to start practice when passed', () => {
    const html = render({ assessment: assessment(true) });
    expect(html).toContain('calibration.completeStartBtn');
    expect(html).not.toContain('calibration.recaptureBtn');
  });

  it('warns and offers recapture, use anyway and reset', () => {
    const html = render({ assessment: assessment(false) });
    expect(html).toContain('calibration.warningTitle');
    expect(html).toContain('calibration.recaptureBtn');
    expect(html).toContain('calibration.useAnywayBtn');
    expect(html).toContain('calibration.resetBtn');
    expect(html).not.toContain('calibration.completeStartBtn');
  });

  it('has only reset when the solve failed', () => {
    const html = render({ assessment: null });
    expect(html).toContain('calibration.failedTitle');
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it('keeps en and ja keys identical', () => {
    expect(Object.keys(translations.en).sort()).toEqual(Object.keys(translations.ja).sort());
  });
});
