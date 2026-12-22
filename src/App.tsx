import { TrainerScreen } from './components/trainer/TrainerScreen';
import { CalibrationScreen } from './components/calibration/CalibrationScreen';
import { DashboardScreen } from './components/dashboard/DashboardScreen';
import { PhoneCameraPage } from './components/camera/PhoneCameraPage';
import { useAppSession } from './hooks/useAppSession';
import { useLanguage } from './hooks/useLanguage';
import './App.css';

function App() {
  // スマホがQRから開く専用ページ。?camera=phone のときは通常UIではなくカメラ送信ページを表示する。
  if (new URLSearchParams(window.location.search).get('camera') === 'phone') {
    return <PhoneCameraPage />;
  }
  return <MainApp />;
}

function MainApp() {
  const {
    mode,
    layout,
    homography,
    calibrationCameraSize,
    calibrationCameraSource,
    calibrationQuality,
    unanalyzedData,
    analyzedData,
    recordingBlob,
    sessionLayout,
    sessionId,
    customLayoutData,
    customLayoutIsSplit,
    actions,
  } = useAppSession();
  const { lang, setLang, t } = useLanguage();

  return (
    <div className="app-shell">
      {/* Navigation Bar */}
      <nav className="app-navbar">
        <h1 className="app-logo">SpartanType Web</h1>
        <div className="app-navbar-right">
          <div className="app-nav-tabs">
            <button
              id="nav-calibration"
              className={`app-nav-tab${mode === 'calibration' ? ' is-active' : ''}`}
              onClick={actions.showCalibration}
            >
              {t('nav.calibration')}
            </button>
            <button
              id="nav-trainer"
              className={`app-nav-tab${mode === 'trainer' ? ' is-active' : ''}`}
              onClick={actions.showTrainer}
              disabled={!homography}
            >
              {t('nav.trainer')}
            </button>
            <button
              id="nav-dashboard"
              className={`app-nav-tab${mode === 'dashboard' ? ' is-active' : ''}`}
              onClick={actions.showDashboard}
            >
              {t('nav.dashboard')}
            </button>
          </div>
          <button
            id="nav-lang-toggle"
            className="app-lang-toggle"
            onClick={() => setLang(lang === 'ja' ? 'en' : 'ja')}
            title={t('nav.langToggleHint')}
          >
            {lang === 'ja' ? '🇯🇵 JA' : '🇺🇸 EN'}
          </button>
        </div>
      </nav>

      <div className="app-content">
        {mode === 'calibration' && (
          <CalibrationScreen
            onComplete={actions.handleCalibrationComplete}
            initialCustomLayoutData={customLayoutData}
            initialCustomLayoutIsSplit={customLayoutIsSplit}
          />
        )}

        {mode === 'trainer' && homography && (
          <TrainerScreen
            layout={layout}
            homography={homography}
            calibrationCameraSize={calibrationCameraSize}
            calibrationCameraSource={calibrationCameraSource}
            calibrationQuality={calibrationQuality}
            onSessionComplete={actions.handleSessionComplete}
            onRecalibrate={actions.showCalibration}
          />
        )}

        {mode === 'dashboard' && (
          <DashboardScreen
            layout={sessionLayout ?? layout}
            sessionId={sessionId}
            initialUnanalyzedData={unanalyzedData}
            initialAnalyzedData={analyzedData}
            initialRecordingBlob={recordingBlob}
            onAnalysisComplete={actions.handleAnalysisComplete}
            onSessionLoaded={actions.handleSessionLoaded}
            onPendingSessionLoaded={actions.handlePendingSessionLoaded}
            onDiscardSession={actions.discardSession}
          />
        )}
      </div>
    </div>
  );
}

export default App;
