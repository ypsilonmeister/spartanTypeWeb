import { useLanguage } from '../../hooks/useLanguage';
import type { AnalysisCoverage } from '../../types/session';

/** Renders nothing for counts that make no sense: imported JSON is not validated. */
export const AnalysisCoverageNotice = ({ coverage }: { coverage: AnalysisCoverage }) => {
  const { t } = useLanguage();
  const { totalKeystrokes: n, processedKeystrokes: m } = coverage;
  if (!Number.isInteger(n) || !Number.isInteger(m) || n <= 0 || m < 0 || m > n) return null;

  return m < n ? (
    <p className="analysis-coverage is-partial" role="status">{t('dashboard.coveragePartial', { m, n })}</p>
  ) : (
    <p className="analysis-coverage">{t('dashboard.coverage', { m, n })}</p>
  );
};
