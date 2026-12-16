'use client';
import { Activity } from '@tuturuuu/icons';
import { ChartBars } from '@tuturuuu/ui/chart-bars';
import { useFormatter, useTranslations } from 'next-intl';
import type { LatencySample } from './use-latency-samples';
import { useMeetingTimeZone } from '../meeting-local-time';

/** Recent round trips as bars, with a per-sample tooltip. */
export function LatencyChart({ samples }: { samples: LatencySample[] }) {
  const t = useTranslations('meet.call');
  const format = useFormatter();
  // The viewer's zone after hydration; the provider's UTC before it.
  const timeZone = useMeetingTimeZone();
  const time = (at: number) =>
    format.dateTime(at, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2 text-sm">
        <Activity aria-hidden className="size-4 text-muted-foreground" />
        <h4 className="flex-1 font-medium">{t('latency_history')}</h4>
        <span className="font-mono text-muted-foreground tabular-nums">
          {samples.at(-1)?.ms ?? '—'} ms
        </span>
      </div>
      {samples.length > 1 ? (
        <ChartBars
          className="h-36"
          label={t('latency_history')}
          data={samples.map(({ at, ms }) => ({ at: String(at), ms }))}
          xKey="at"
          series={[
            { key: 'ms', label: t('round_trip'), color: 'var(--chart-1)' },
          ]}
          tickFormatter={(value) => time(Number(value))}
          labelFormatter={(value) => time(Number(value))}
          valueFormatter={(value) => `${value} ms`}
          legend={false}
        />
      ) : (
        <p
          role="status"
          className="grid h-36 place-items-center rounded-lg border border-dashed text-muted-foreground text-xs"
        >
          {t('collecting_samples')}
        </p>
      )}
    </div>
  );
}
