import { useLanguage } from '../../hooks/useLanguage';
import type { CompatibilityReport } from '../../domain/browserCompatibility';
import '../../styles/compatibility.css';

interface CompatibilityNoticeProps {
  report: CompatibilityReport;
  /** The user chose "Continue anyway" on the blocked panel. */
  continued: boolean;
  dismissed: boolean;
  /** False on screens that work without the missing features (Dashboard). */
  showBlockedPanel: boolean;
  onContinue: () => void;
  onDismiss: () => void;
}

export const CompatibilityNotice = ({
  report,
  continued,
  dismissed,
  showBlockedPanel,
  onContinue,
  onDismiss,
}: CompatibilityNoticeProps) => {
  const { t } = useLanguage();
  if (report.level === 'supported') return null;

  const isUnacknowledgedBlock = report.level === 'blocked' && !continued;
  const isPanel = isUnacknowledgedBlock && showBlockedPanel;
  // Dashboard stays usable while blocked; the panel returns on the other screens.
  if (isUnacknowledgedBlock && !showBlockedPanel) return null;
  if (!isPanel && dismissed) return null;

  const issues = report.issues.map((issue) => (
    <li key={issue.id} className={`compat-issue is-${issue.severity}`}>
      {t(`compat.issue.${issue.id}`)}
    </li>
  ));

  if (isPanel) {
    return (
      <div className="compat-panel" role="alert">
        <h2 className="compat-panel-title">{t('compat.blockedTitle')}</h2>
        <ul className="compat-list">{issues}</ul>
        <p className="compat-panel-note">{t('compat.blockedNote')}</p>
        <button type="button" className="compat-btn" onClick={onContinue}>
          {t('compat.continue')}
        </button>
      </div>
    );
  }

  return (
    <div className={`compat-notice is-${report.level}`} role="status">
      <div className="compat-notice-body">
        <strong>
          {t(report.level === 'blocked' ? 'compat.blockedTitle' : 'compat.limitedTitle')}
        </strong>
        <ul className="compat-list">{issues}</ul>
      </div>
      <button type="button" className="compat-btn" onClick={onDismiss}>
        {t('compat.dismiss')}
      </button>
    </div>
  );
};
