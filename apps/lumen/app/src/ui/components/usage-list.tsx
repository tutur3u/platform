import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { Insights } from '../../insights/types';
import { knownCost } from '../../usage/charges';
import type { UsageDimension, UsageGroup } from '../../usage/types';
import { useI18n } from '../i18n';
import { spentText } from '../model-catalog-api';
import { dollars } from './budget-settings';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import type { Metric } from './usage-chart';
import { DIMENSIONS } from './usage-details';
import type { useUsageNames } from './usage-names';

const SHOWN = 5;
/** The service sends no more groups than this, so there may be others. */
const MOST = 100;
const amount = (row: UsageGroup, metric: Metric) => metric === 'cost' ? knownCost(row).cost : metric === 'tokens' ? row.totalTokens : row.requests;

/** What the chosen days went to, the most first. The figure is the one of the chart above. */
export function UsageList({ data, metric, dimension, setDimension, names, open }: {
  data: Insights; metric: Metric; dimension: UsageDimension; setDimension: (value: UsageDimension) => void; names: ReturnType<typeof useUsageNames>; open: (name: string) => void;
}) {
  const { t, language } = useI18n();
  const [all, setAll] = useState(false);
  const count = new Intl.NumberFormat(language);
  const rows = data.usage[dimension].toSorted((a, b) => (amount(b, metric) ?? -1) - (amount(a, metric) ?? -1) || b.requests - a.requests);
  const most = Math.max(0, ...rows.map((row) => amount(row, metric) ?? 0));
  // Where the model ran isn't said: a model server may be another computer, and requests don't keep its address.
  const here = t('insights.free');
  const write = (row: UsageGroup, free: boolean) => {
    const value = amount(row, metric);
    if (metric === 'cost' && free) return here;
    if (value === null) return t(metric === 'cost' ? 'usage.unknownCost' : 'insights.tokensUnknown');
    return metric === 'cost' ? spentText(t, dollars(value, language), row) : metric === 'tokens' ? t('usage.tokens', { n: count.format(value) }) : t(value === 1 ? 'insights.oneRequest' : 'insights.nRequests', { n: count.format(value) });
  };
  return (
    <SettingsSection title={t(`insights.by.${metric}`, { group: t(`insights.group.${dimension}`) })} action={
      <Select value={dimension} onValueChange={(value) => { setDimension(value as UsageDimension); setAll(false); }}>
        <SelectTrigger className="h-8 w-36" aria-label={t('insights.group')}><SelectValue /></SelectTrigger>
        <SelectContent align="end">{DIMENSIONS.map((item) => <SelectItem key={item} value={item}>{t(`insights.${item}`)}</SelectItem>)}</SelectContent>
      </Select>
    }>
      {!rows.length && <p className="p-4 text-muted-foreground text-sm md:px-5">{t('insights.noEvents')}</p>}
      {rows.length > 0 && <ul className="usage-list">
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => {
          const free = names.free(dimension, row.name);
          const quiet = amount(row, metric) === null || (metric === 'cost' && free);
          return (
            <li key={row.name}><button type="button" title={row.name} onClick={() => open(row.name)}>
              <span className="truncate font-medium">{names.name(dimension, row.name)}{free && metric !== 'cost' && <span className="ml-2 font-normal text-muted-foreground text-xs">{here}</span>}</span>
              <svg aria-hidden="true" data-share="" className="usage-bar"><rect width="100%" height="100%" rx="4" />{!quiet && most > 0 && (amount(row, metric) ?? 0) > 0 && <rect width={`${Math.max(1, 100 * amount(row, metric)! / most)}%`} height="100%" rx="4" />}</svg>
              <span className={quiet ? 'text-right text-muted-foreground' : 'text-right tabular-nums'}>{write(row, free)}</span>
            </button></li>
          );
        })}
      </ul>}
      {!all && rows.length > SHOWN && <div className="px-2 py-1 md:px-3"><Button type="button" size="sm" variant="ghost" onClick={() => setAll(true)}>{t(rows.length < MOST ? 'insights.pickAll' : 'insights.pickFirst', { n: rows.length })}</Button></div>}
    </SettingsSection>
  );
}
