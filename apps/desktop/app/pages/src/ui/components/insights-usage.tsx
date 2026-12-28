import { Coins, Hash, MessageSquare } from '@tuturuuu/icons/lucide';
import { useState } from 'react';
import type { Insights } from '../../insights/types';
import type { UsageDimension } from '../../usage/types';
import { useI18n } from '../i18n';
import { usageColumns } from '../lib/usage-columns';
import type { Period, Step } from '../lib/usage-period';
import { dollars, limitMoney } from './budget-settings';
import { IconChoices } from './setting-parts';
import { type Metric, UsageChart } from './usage-chart';
import { UsageDetails } from './usage-details';
import type { UsageEventFilter } from './usage-events';
import { UsageList } from './usage-list';
import { useUsageNames } from './usage-names';
import { usageRows } from './usage-rows';
import { UsageSummary } from './usage-summary';

const METRICS = ['cost', 'requests', 'tokens'] as const satisfies readonly Metric[];
const METRIC_ICONS = { requests: MessageSquare, tokens: Hash, cost: Coins };
const TITLES = { requests: 'insights.requestsTime', tokens: 'insights.tokensTime', cost: 'insights.costTime' } as const;

export function InsightsUsage({ data, period, step, editing, drill, openLogs }: {
  data: Insights; period: Period; step: Step; editing: boolean; drill: (filter: UsageEventFilter) => void; openLogs: () => void;
}) {
  const { t, language } = useI18n();
  const [picked, setPicked] = useState<Metric>();
  const [dimension, setDimension] = useState<UsageDimension>('models');
  const names = useUsageNames(data);
  const count = new Intl.NumberFormat(language);
  const short = new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 });
  const all = { start: period.first, end: period.last };
  // Somebody who only uses models on this computer has no costs to look at.
  const metric = picked ?? (data.usage.total.costUsd ? 'cost' : 'requests');
  const hourly = data.hours && period.start === period.end;
  const columns = hourly
    ? usageColumns(data.hours!.map((row) => ({ name: row.name, requests: row.requests, tokens: row.totalTokens, cost: row.costUsd })), period, 'hour', language)
    : usageColumns(usageRows(data.usage.days, step), period, step, language);
  return (
    <div className="space-y-6">
      <UsageSummary data={data} period={period} editing={editing} openRequests={() => drill(all)} openLogs={openLogs} />
      <div className="space-y-4">
        <IconChoices label={t('insights.metric')} value={metric} onChange={setPicked}
          choices={METRICS.map((value) => ({ value, label: t(`insights.metric.${value}`), icon: METRIC_ICONS[value] }))} />
        <UsageChart columns={columns} metric={metric} title={t(TITLES[metric])}
          axis={(value) => metric !== 'cost' ? short.format(value) : value >= 1 ? limitMoney(value, 'USD', language) : dollars(value, language)}
          write={(value) => metric === 'cost' ? dollars(value, language) : metric === 'tokens' ? t('usage.tokens', { n: count.format(value) }) : t(value === 1 ? 'insights.oneRequest' : 'insights.nRequests', { n: count.format(value) })}
          select={(column) => drill({ start: Math.max(column.from, period.first), end: Math.min(column.to, period.last), label: column.label })} />
      </div>
      <UsageList data={data} metric={metric} dimension={dimension} setDimension={setDimension} names={names}
        open={(name) => drill({ ...all, dimension, name, label: names.name(dimension, name) })} />
      <UsageDetails data={data} step={step} dimension={dimension} setDimension={setDimension} names={names}
        open={(name) => drill({ ...all, dimension, name, label: names.name(dimension, name) })} openAll={() => drill(all)} />
    </div>
  );
}
