import { useState } from 'react';
import { useI18n } from '../i18n';
import { DateInput } from './date-input';

function localDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/** Two days chosen by the reader, the last 30 days at first. `valid` is false for an impossible range. */
export function useDateRange() {
  const [start, setStart] = useState(() => localDate(new Date(Date.now() - 30 * 86_400_000)));
  const [end, setEnd] = useState(() => localDate(new Date()));
  const first = Date.parse(`${start}T00:00:00`);
  const last = Date.parse(`${end}T23:59:59.999`);
  return { start, end, setStart, setEnd, first, last, valid: Number.isFinite(first) && Number.isFinite(last) && first <= last };
}

export function DateRange({ range }: { range: ReturnType<typeof useDateRange> }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap gap-2">
      <label className="text-muted-foreground text-xs">{t('insights.from')}<DateInput aria-label={t('insights.from')} className="w-40 text-foreground" value={range.start} max={range.end} onChange={range.setStart} /></label>
      <label className="text-muted-foreground text-xs">{t('insights.until')}<DateInput aria-label={t('insights.until')} className="w-40 text-foreground" value={range.end} min={range.start} onChange={range.setEnd} /></label>
    </div>
  );
}
