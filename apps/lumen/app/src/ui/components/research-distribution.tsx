import { useI18n } from '../i18n';
import type { FieldProfile } from '../lib/research-profile';
import type { Collection, StoredRecord } from '../types';

// A rounded 100% hides missing cells in large collections.
export function shareFormatter(language: string) {
  const normal = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 });
  const precise = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 3 });
  return (part: number, total: number) => {
    const ratio = part / total;
    return ratio < 0.001 || ratio > 0.999 ? precise.format(ratio) : normal.format(ratio);
  };
}

export function ShareBar({ count, total, comparison = false }: { count: number; total: number; comparison?: boolean }) {
  return (
    <svg width="100%" height="5" aria-hidden="true" className="block overflow-hidden rounded-full bg-foreground/10">
      <rect width={`${total ? 100 * count / total : 0}%`} height="5" rx="2.5"
        fill={comparison ? 'var(--chart-4)' : 'var(--chart-1)'} />
    </svg>
  );
}

interface SummaryProps {
  profile: FieldProfile;
  other?: FieldProfile;
}

export function ResearchRange({ profile, other }: SummaryProps) {
  const { t, language } = useI18n();
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 12 });
  const metrics = ['min', 'median', 'max'] as const;
  if (!profile.range && !other?.range) return <p className="text-muted-foreground text-xs">{t('research.noValues')}</p>;
  return (
    <table className="w-full table-fixed text-left text-xs tabular-nums [overflow-wrap:anywhere]">
      <caption className="sr-only">{t('research.range')}</caption>
      <thead className="text-muted-foreground">
        <tr>
          {other && <th scope="col" className="font-medium">{t('research.scope')}</th>}
          {metrics.map((key) => <th key={key} scope="col" className="p-1 font-medium">{t(`research.${key}`)}</th>)}
        </tr>
      </thead>
      <tbody>
        {[profile, other].map((item, i) => item && (
          <tr key={i} className={i ? 'text-muted-foreground' : 'font-semibold text-sm'}>
            {other && <th scope="row" className="pr-1 font-semibold text-xs">{t(i ? 'research.other' : 'research.selected')}</th>}
            {metrics.map((key) => (
              <td key={key} className="p-1" title={item.range && String(item.range[key])}>
                {item.range ? format.format(item.range[key]) : '—'}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ResearchDistribution({ collection, profile, other, select }: SummaryProps & {
  collection: Collection;
  select: (matches: StoredRecord[]) => void;
}) {
  const { t, language, optionLabel } = useI18n();
  const percent = shareFormatter(language);
  const { categorical, distribution, field } = profile;
  const compare = categorical && other?.present ? other : undefined;
  const groups = compare ? [
    ...distribution,
    ...compare.distribution
      .filter(({ label }) => !distribution.some((group) => group.label === label))
      .map(({ label }) => ({ label, rows: [] as StoredRecord[] })),
  ] : distribution;
  const note = field.type === 'text' || field.type === 'longtext' ? 'research.textRule'
    : field.type === 'relation' ? 'research.linkRule' : 'research.repeatRule';

  if (!profile.present) return <p className="text-muted-foreground text-xs">{t('research.noValues')}</p>;
  return (
    <div className="space-y-1 text-xs">
      {!!groups.length && (
        <>
          <p className="text-muted-foreground">
            {t(!categorical ? 'research.top' : compare ? 'research.compare' : 'research.share')}
          </p>
          <div className="max-h-40 overflow-y-auto">
            {groups.map(({ label, rows }, index) => {
              const name = typeof label === 'boolean' ? t(label ? 'app.yes' : 'app.no')
                : label === undefined ? t('research.group', { n: index + 1 }) : field.type === 'choice' ? optionLabel(collection, label) : label;
              const matches = compare ? compare.distribution.find((group) => group.label === label)?.rows.length ?? 0 : 0;
              const share = percent(rows.length, profile.present);
              return (
                <button key={index} type="button" disabled={!rows.length} onClick={() => select(rows)}
                  className="grid min-h-9 w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 rounded-lg px-1 text-left enabled:hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  {rows.length > 0 && <span className="sr-only">{t('research.selectGroup')}</span>}
                  <span className="truncate font-semibold" title={name}>{name}</span>
                  <span className="block space-y-1">
                    <ShareBar count={rows.length} total={profile.present} />
                    {compare && <ShareBar count={matches} total={compare.present} comparison />}
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="block">{rows.length.toLocaleString(language)} · {share}</span>
                    {compare && <span className="block text-muted-foreground">
                      {matches.toLocaleString(language)} · {percent(matches, compare.present)}
                    </span>}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {!categorical && <p className="text-muted-foreground">{t(note)}</p>}
    </div>
  );
}
