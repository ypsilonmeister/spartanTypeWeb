import React, { useMemo, useRef, useState } from 'react';
import type { KeyboardLayout } from '../../types/kle';
import type { SessionData, UnanalyzedSessionData } from '../../types/session';
import type { ReplayFixture } from '../../types/replay';
import { buildKeystrokeTreeView } from '../../domain/keystrokeTree';
import { summarizeKeystrokes } from '../../domain/keystrokeStats';
import { useLanguage } from '../../hooks/useLanguage';
import { ScoreSummary } from './ScoreSummary';
import { HabitAnalyzer } from './HabitAnalyzer';
import { KeyboardHeatmap } from './KeyboardHeatmap';
import { GrowthTreeCanvas } from '../tree/GrowthTreeCanvas';
import { AnalysisPhase } from './AnalysisPhase';
import { decodePendingSession, isPendingSession, type PendingSession } from '../../utils/pendingSession';
import { getVideoFileExtension } from '../../utils/mediaRecording';
import '../../styles/dashboard.css';

interface DashboardScreenProps {
  layout: KeyboardLayout;
  initialUnanalyzedData?: UnanalyzedSessionData | null;
  initialAnalyzedData?: SessionData | null;
  initialRecordingBlob?: Blob | null;
  sessionId?: number;
  onAnalysisComplete: (data: SessionData) => void;
  onSessionLoaded: (data: SessionData) => void;
  onPendingSessionLoaded: (session: PendingSession) => void;
  onDiscardSession: () => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  layout,
  initialUnanalyzedData,
  initialAnalyzedData,
  initialRecordingBlob,
  sessionId,
  onAnalysisComplete,
  onSessionLoaded,
  onPendingSessionLoaded,
  onDiscardSession,
}) => {
  const { t } = useLanguage();
  // A translation key, so that the message follows a language switch.
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const latestLoad = useRef(0);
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
    () => (sessionData ? buildKeystrokeTreeView(
      sessionData.keystrokes,
      'Fingers',
      (token) => t(`dashboard.tree.${token}`)
    ) : null),
    [sessionData, t]
  );

  const stats = useMemo(
    () => (sessionData ? summarizeKeystrokes(sessionData.keystrokes) : null),
    [sessionData]
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    // Lets the same file be chosen again.
    input.value = '';
    if (!file) return;

    const request = ++latestLoad.current;
    const isStale = () => request !== latestLoad.current;
    try {
      let apply: () => void;
      if (await isPendingSession(file)) {
        const session = await decodePendingSession(file);
        apply = () => onPendingSessionLoaded(session);
      } else {
        const data = JSON.parse(await file.text()) as SessionData;
        if (!data.keystrokes || !data.frames) {
          throw new Error('Invalid session file format');
        }
        apply = () => onSessionLoaded(data);
      }
      if (isStale()) return;
      setErrorKey(null);
      setReplayCapture(null);
      apply();
    } catch (err) {
      if (isStale()) return;
      console.error('Failed to load session file:', err);
      setErrorKey('dashboard.loadError');
    }
  };

  const handleExportJSON = () => {
    if (!sessionData) return;
    const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(
      JSON.stringify(sessionData, null, 2)
    )}`;
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', jsonString);
    downloadAnchor.setAttribute('download', `spartan-session-${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleExportReplay = () => {
    if (!replayCapture) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(replayCapture)], { type: 'application/json' })
    );
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', url);
    downloadAnchor.setAttribute('download', `spartan-replay-${Date.now()}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportRecording = () => {
    if (!recordingBlob) return;
    const url = URL.createObjectURL(recordingBlob);
    const extension = getVideoFileExtension(recordingBlob.type);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', url);
    downloadAnchor.setAttribute('download', `spartan-recording-${Date.now()}.${extension}`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <h2>{t('dashboard.title')}</h2>
        <div className="upload-section">
          {sessionData && (
            <button 
              onClick={handleExportJSON}
              className="upload-btn upload-btn-export-json"
            >
              {t('dashboard.exportSession')}
            </button>
          )}
          {replayCapture && (
            <button onClick={handleExportReplay} className="upload-btn upload-btn-export-json">
              {t('dashboard.exportReplay')}
            </button>
          )}
          {recordingBlob && (
            <button
              onClick={handleExportRecording}
              className="upload-btn upload-btn-export-recording"
            >
              {t('dashboard.exportRecording')}
            </button>
          )}
          <label className="upload-btn">
            {t('dashboard.loadSession')}
            <input 
              type="file" 
              onChange={handleFileUpload} 
              className="visually-hidden-input"
            />
          </label>
        </div>
      </div>

      {errorKey && <div className="error-banner" role="alert">{t(errorKey)}</div>}

      {!sessionData && !unanalyzedData && (
        <div className="empty-state">
          <p>{t('dashboard.empty')}</p>
        </div>
      )}

      {!sessionData && unanalyzedData && !unanalyzedData.blob && (
        <div className="empty-state no-video-state" role="status">
          <p>{t('dashboard.noVideoCannotJudge')}</p>
        </div>
      )}

      {!sessionData && unanalyzedData && unanalyzedData.blob && (
        <AnalysisPhase
          key={sessionId}
          onDiscard={onDiscardSession}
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
                caption={t('dashboard.tree.caption')}
              />
            </div>
          </div>

          <div className="heatmap-section">
            <h3>{t('dashboard.heatmapTitle')}</h3>
            <p className="subtitle">{t('dashboard.heatmapLegend')}</p>
            <div className="heatmap-scroll">
              <KeyboardHeatmap layout={layout} byCode={stats.byCode} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
