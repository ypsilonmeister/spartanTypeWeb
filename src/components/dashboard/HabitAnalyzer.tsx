import React, { useMemo } from 'react';
import type { KeystrokeLog } from '../../types/session';
import { useLanguage } from '../../hooks/useLanguage';

interface HabitAnalyzerProps {
  wrongKeystrokes: readonly KeystrokeLog[];
}

export const HabitAnalyzer: React.FC<HabitAnalyzerProps> = ({ wrongKeystrokes }) => {
  const { t } = useLanguage();
  const habits = useMemo(() => {
    const labels: { id: string, count: number }[] = [];

    // Analyze specific bad habits
    let leftPinkyAvoidance = 0;
    let rightPinkyAvoidance = 0;
    let indexOverreach = 0;
    let thumbErrors = 0;

    wrongKeystrokes.forEach(ks => {
      const expected = Array.isArray(ks.expectedFinger) ? ks.expectedFinger[0] : ks.expectedFinger;
      const predicted = ks.predictedFinger;

      if (!expected || !predicted) return;

      // 1. Pinky Avoidance
      if (expected === 'LeftPinky' && predicted !== 'LeftPinky') {
        leftPinkyAvoidance++;
      }
      if (expected === 'RightPinky' && predicted !== 'RightPinky') {
        rightPinkyAvoidance++;
      }

      // 2. Index Overreach (Index finger pressing keys meant for middle/ring)
      if (predicted.includes('Index') && !expected.includes('Index')) {
        indexOverreach++;
      }

      // 3. Thumb misuse
      if (expected.includes('Thumb') && !predicted.includes('Thumb')) {
        thumbErrors++;
      }
    });

    if (leftPinkyAvoidance > 3) labels.push({ id: 'leftPinky', count: leftPinkyAvoidance });
    if (rightPinkyAvoidance > 3) labels.push({ id: 'rightPinky', count: rightPinkyAvoidance });
    if (indexOverreach > 5) labels.push({ id: 'indexOverreach', count: indexOverreach });
    if (thumbErrors > 2) labels.push({ id: 'thumbMisuse', count: thumbErrors });

    return labels.sort((a, b) => b.count - a.count);
  }, [wrongKeystrokes]);

  return (
    <div className="dashboard-card habit-analyzer">
      <h3>{t('dashboard.habitsTitle')}</h3>
      {habits.length === 0 ? (
        <p className="no-habits">{t('dashboard.noHabits')}</p>
      ) : (
        <ul className="habit-list">
          {habits.map((h) => (
            <li key={h.id} className="habit-item">
              <span className="habit-badge">{t(`dashboard.habit.${h.id}.name`)}</span>
              <span className="habit-desc">{t(`dashboard.habit.${h.id}.description`)}</span>
              <span className="habit-count">{t('dashboard.habitCount', { count: h.count })}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
