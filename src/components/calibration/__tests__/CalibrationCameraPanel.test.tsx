import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LanguageContext } from '../../../i18n/languageContext';
import type { CalibrationPhase } from '../../../types/calibrationFlow';
import { CalibrationCameraPanel } from '../CalibrationCameraPanel';

const render = (phase: CalibrationPhase, draggedPointIndex: number | null = null) =>
  renderToStaticMarkup(
    <LanguageContext.Provider value={{ lang: 'en', setLang: vi.fn(), t: (key) => key }}>
      <CalibrationCameraPanel
        error={null}
        modelError={null}
        delegate={null}
        detectError={null}
        isReady
        phase={phase}
        draggedPointIndex={draggedPointIndex}
        videoRef={{ current: null }}
        canvasRef={{ current: null }}
        cameraSource="local"
        remoteStatus="idle"
        offer={null}
        onCameraSourceChange={vi.fn()}
        onSubmitAnswer={vi.fn()}
        onRestartRemote={vi.fn()}
        onCanvasPointerDown={vi.fn()}
        onCanvasPointerMove={vi.fn()}
        onCanvasPointerEnd={vi.fn()}
      />
    </LanguageContext.Provider>
  );

describe('CalibrationCameraPanel', () => {
  // touch-action: none はこの 2 クラスに掛かるので、完了画面以外ではスクロールできる。
  it('marks the canvas draggable only when complete', () => {
    for (const phase of ['select', 'home', 'corners'] as const) {
      expect(render(phase)).not.toMatch(/is-drag/);
    }
    expect(render('complete')).toContain('is-draggable');
    expect(render('complete', 0)).toContain('is-dragging');
  });
});
