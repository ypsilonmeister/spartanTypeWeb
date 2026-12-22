import React, { useMemo, useState } from 'react';
import type { KeyboardLayout } from '../../types/kle';
import type { SessionData, UnanalyzedSessionData } from '../../types/session';
import type { ReplayFixture } from '../../types/replay';
import { buildKeystrokeTreeView } from '../../domain/keystrokeTree';
import { summarizeKeystrokes } from '../../domain/keystrokeStats';
import { isSameLayout, parseSessionData } from '../../domain/sessionFile';
import { downloadBlob } from '../../infra/download';
import { useLanguage } from '../../hooks/useLanguage';
import { ScoreSummary } from './ScoreSummary';
import { HabitAnalyzer } from './HabitAnalyzer';
import { KeyboardHeatmap } from './KeyboardHeatmap';
import { GrowthTreeCanvas } from '../tree/GrowthTreeCanvas';
import { AnalysisPhase } from './AnalysisPhase';
import { getVideoFileExtension } from '../../utils/mediaRecording';
import '../../styles/dashboard.css';

interface DashboardScreenProps {
  layout: KeyboardLayout;
  initialUnanalyzedData?: UnanalyzedSessionData | null;
  initialAnalyzedData?: SessionData | null;
  initialRecordingBlob?: Blob | null;
  onAnalysisComplete: (data: SessionData) => void;
  onSessionLoaded: (data: SessionData) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  layout,
  initialUnanalyzedData,
  initialAnalyzedData,
  initialRecordingBlob,
  onAnalysisComplete,
  onSessionLoaded,
}) => {
  const { t } = useLanguage();
  const [error, setError] = useState<string | null>(null);
  // Developer-only capture for the replay harness (docs/replay-harness.md).
  const [replayEnabled] = useState(
    () => new URLSearchParams(window.location.search).get('replay') === '1'
  );
  const [replayCapture, setReplayCapture] = useState<ReplayFixture | null>(null);
  const sessionData = initialAnalyzedData || null;
  const unanalyzedData = initialUnanalyzedData || null;
  const recordingBlob = initialRecordingBlob || initialUnanalyzedData?.blob || null;

  // A recorded session carries no dictionary, so its tree is grown from the
  // structure the log does have: hand ➔ finger ➔ key.
  const fingerTree = useMemo(
    () => (sessionData ? buildKeystrokeTreeView(sessionData.keystrokes, 'Fingers') : null),
    [sessionData]
  );

  const stats = useMemo(
    () => (sessionData ? summarizeKeystrokes(sessionData.keystrokes) : null),
    [sessionData]
  );

  // Judgements in a session belong to the layout it was recorded with.
  const sessionLayout = sessionData?.layout ?? layout;
  const layoutNotice = !sessionData
    ? null
    : !sessionData.layout
      ? t('dashboard.layoutNotRecorded')
      : isSameLayout(sessionData.layout, layout) ? null : t('dashboard.layoutDiffers');

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = parseSessionData(event.target?.result as string);
        
        setError(null);
        setReplayCapture(null);
        onSessionLoaded(data);
      } catch (err) {
        console.error('Failed to parse session data:', err);
        setError('Failed to load session file. Ensure it is a valid spartan-session JSON.');
      }
    };
    reader.readAsText(file);
  };

  const handleExportJSON = () => {
    if (!sessionData) return;
    downloadBlob(
      new Blob([JSON.stringify(sessionData)], { type: 'application/json' }),
      `spartan-session-${Date.now()}.json`
    );
  };

  const handleExportReplay = () => {
    if (!replayCapture) return;
    downloadBlob(
      new Blob([JSON.stringify(replayCapture)], { type: 'application/json' }),
      `spartan-replay-${Date.now()}.json`
    );
  };

  const handleExportRecording = () => {
    if (!recordingBlob) return;
    const extension = getVideoFileExtension(recordingBlob.type);
    downloadBlob(recordingBlob, `spartan-recording-${Date.now()}.${extension}`);
  };

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <h2>Session Analysis Dashboard</h2>
        <div className="upload-section">
          {sessionData && (
            <button 
              onClick={handleExportJSON}
              className="upload-btn upload-btn-export-json"
            >
              Export Session JSON
            </button>
          )}
          {replayCapture && (
            <button onClick={handleExportReplay} className="upload-btn upload-btn-export-json">
              Export Replay Data
            </button>
          )}
          {recordingBlob && (
            <button
              onClick={handleExportRecording}
              className="upload-btn upload-btn-export-recording"
            >
              Export Recording Video
            </button>
          )}
          <label className="upload-btn">
            Load Session JSON
            <input 
              type="file" 
              accept=".json" 
              onChange={handleFileUpload} 
              className="visually-hidden-input"
            />
          </label>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {!sessionData && !unanalyzedData && !error && (
        <div className="empty-state">
          <p>Upload a recorded spartan-session JSON file to view your typing analysis.</p>
        </div>
      )}

      {!sessionData && unanalyzedData && !unanalyzedData.blob && !error && (
        <div className="empty-state no-video-state" role="status">
          <p>{t('dashboard.noVideoCannotJudge')}</p>
        </div>
      )}

      {!sessionData && unanalyzedData && unanalyzedData.blob && !error && (
        <AnalysisPhase
          unanalyzedData={unanalyzedData}
          layout={layout}
          onAnalysisComplete={onAnalysisComplete}
          onReplayCapture={replayEnabled ? setReplayCapture : undefined}
        />
      )}

      {stats && (
        <div className="dashboard-content">
          <div className="dashboard-main-grid">
            {/* Left side: scores and habits */}
            <div className="dashboard-summary-column">
              <ScoreSummary stats={stats} />
              <HabitAnalyzer wrongKeystrokes={stats.wrongKeystrokes} />
            </div>
            
            {/* Right side: generated tree */}
            <div className="dashboard-tree-column">
              <GrowthTreeCanvas
                tree={fingerTree}
                width={320}
                height={380}
                caption="Finger Accuracy Tree"
              />
            </div>
          </div>

          <div className="heatmap-section">
            <h3>Error Heatmap</h3>
            <p className="subtitle">{t('dashboard.heatmapLegend')}</p>
            {layoutNotice && <p className="subtitle" role="status">{layoutNotice}</p>}
            <div className="heatmap-scroll">
              <KeyboardHeatmap layout={sessionLayout} byCode={stats.byCode} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
