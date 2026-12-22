import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LanguageContext } from '../../../i18n/languageContext';
import { TrainerControls } from '../TrainerControls';

type TrainerControlsProps = Parameters<typeof TrainerControls>[0];

function renderControls(overrides: Partial<TrainerControlsProps> = {}) {
  const props: TrainerControlsProps = {
    hasCalibration: true,
    isRecording: false,
    isStartingRecording: false,
    cameraSource: 'local',
    remoteStatus: 'idle',
    offer: null,
    onCameraSourceChange: vi.fn(),
    onSubmitAnswer: vi.fn(),
    onRestartRemote: vi.fn(),
    practiceCategory: 'plant',
    practiceCategoryLabels: {
      plant: 'Plant',
      programmer: 'Programmer',
      beginner: 'Beginner',
    },
    onPracticeCategoryChange: vi.fn(),
    analysisMode: 'offline',
    onAnalysisModeChange: vi.fn(),
    isWorkerReady: true,
    recordingCapability: { available: true, mimeType: 'video/webm' },
    onToggleRecording: vi.fn(),
    ...overrides,
  };

  return renderToStaticMarkup(
    <LanguageContext.Provider value={{ lang: 'en', setLang: vi.fn(), t: (key) => key }}>
      <TrainerControls {...props} />
    </LanguageContext.Provider>
  );
}

describe('TrainerControls', () => {
  it('allows switching analysis mode and starting when idle', () => {
    const html = renderControls({ isRecording: false, isStartingRecording: false });
    expect(html).toContain('<button class="trainer-mode-btn is-active">trainer.modeOffline</button>');
    expect(html).toContain('<button class="trainer-mode-btn">trainer.modeRealtime</button>');
    expect(html).toContain('<button class="trainer-record-btn">trainer.startBtn</button>');
  });

  it('disables analysis mode switching, category switching, camera selector, and start button while starting recording', () => {
    const html = renderControls({ isRecording: false, isStartingRecording: true });
    expect(html).toContain('<button disabled="" class="trainer-mode-btn is-active">trainer.modeOffline</button>');
    expect(html).toContain('<button disabled="" class="trainer-mode-btn">trainer.modeRealtime</button>');
    expect(html).toContain('<button disabled="" class="trainer-category-btn is-active">Plant</button>');
    expect(html).toContain('<button disabled="" class="trainer-record-btn">trainer.startBtn</button>');
    expect(html).not.toContain('cam-source');
  });

  const cameraMismatch = { reason: 'aspect' as const };

  it.each([
    { status: 'checking' as const },
    { status: 'aligned' as const },
    { status: 'shifted' as const, offsetU: 1 },
    { status: 'unverified' as const },
  ])('renders the $status home check and hides it during a mismatch', (homeCheck) => {
    const text = `trainer.homeCheck.${homeCheck.status}`;
    expect(renderControls({ homeCheck, isRecording: true })).toContain(text);
    expect(renderControls({ homeCheck, isRecording: true, cameraMismatch })).not.toContain(text);
  });

  it('shows the mismatch with Recalibrate and disables start', () => {
    const html = renderControls({ cameraMismatch });
    expect(html).toContain('role="alert"');
    expect(html).toContain('trainer.cameraMismatch.aspect');
    expect(html).toContain('trainer.recalibrate');
    expect(html).not.toContain('trainer.calibrationActive');
    expect(html).toContain('<button disabled="" class="trainer-record-btn">trainer.startBtn</button>');
  });

  it('keeps Stop enabled and hides Recalibrate while recording', () => {
    const html = renderControls({
      cameraMismatch,
      isRecording: true,
      analysisMode: 'realtime',
      isWorkerReady: false,
    });
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('trainer.recalibrate');
    expect(html).toContain('<button class="trainer-record-btn is-recording">trainer.stopBtn</button>');
  });
});
