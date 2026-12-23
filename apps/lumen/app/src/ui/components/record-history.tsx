import type { RecordVersion } from '../../data/history-types';
import { useI18n } from '../i18n';

/** How relevance moved over the last versions, as a small line. */
export function RelevanceTrend({ versions, field }: { versions: RecordVersion[]; field?: string }) {
  const { t, language } = useI18n();
  const points = versions.slice(0, 30).reverse().flatMap((version) => {
    const value = field ? version.fields?.[field]?.relevance : version.score;
    return value == null ? [] : [value];
  });
  // A line that never moves says nothing.
  if (points.length < 2 || new Set(points.map((value) => Math.round(value * 100))).size < 2) return null;
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const label = t('history.relevanceTrend', { first: percent.format(points[0]!), last: percent.format(points.at(-1)!) });
  return <svg role="img" aria-label={label} viewBox="0 0 120 24" className={`h-6 shrink-0 text-info ${field ? 'hidden w-12 sm:block' : 'w-24'}`}>
    <title>{label}</title>
    <polyline fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" points={points.map((value, i) => `${2 + i * 116 / (points.length - 1)},${22 - value * 20}`).join(' ')} />
  </svg>;
}
