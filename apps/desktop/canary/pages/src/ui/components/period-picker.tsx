import { CalendarDays, Check, ChevronDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type KeyboardEvent, useState } from 'react';
import { useI18n } from '../i18n';
import { addDays, daysText, localDay, type Period, type PeriodId, periodOf, PERIODS } from '../lib/usage-period';
import { useMinute } from '../relative-times';
import { DateInput } from './date-input';

/** The days a page is about. They follow the calendar, so "Today" is still today after midnight. `most` is how many days may be chosen. */
export function usePeriod(initial: PeriodId, most?: number) {
  useMinute();
  const [id, setId] = useState(initial);
  const [own, setOwn] = useState(() => ({ start: addDays(localDay(Date.now()), -29), end: localDay(Date.now()) }));
  const period = periodOf(id, own, undefined, most);
  return {
    ...period,
    /** Own dates start with the days that were on the page before. */
    choose: (next: PeriodId) => { if (next === 'own' && id !== 'own') setOwn({ start: period.start, end: period.end }); setId(next); },
    setOwn: (part: Partial<typeof own>) => setOwn((before) => ({ ...before, ...part })),
  };
}

/** The period in words, such as "This month" or "3–9 Dec 2026". */
export function usePeriodText() {
  const { t, language } = useI18n();
  return ({ id, start, end }: Pick<Period, 'id' | 'start' | 'end'>) => id === 'own' ? daysText(start, end, language) : t(`period.${id}`);
}

/** One button for the days: the usual periods, and two dates for any other. */
export function PeriodPicker({ period }: { period: ReturnType<typeof usePeriod> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const words = usePeriodText()(period);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')];
    event.preventDefault();
    rows[(rows.indexOf(document.activeElement as HTMLElement) + step + rows.length) % rows.length]?.focus();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`${t('period.title')}: ${words}`}>
          <CalendarDays aria-hidden="true" /><span className="truncate">{words}</span><ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} aria-label={t('period.title')} className="w-64 max-w-[calc(100vw-1rem)] p-1.5">
        <div role="radiogroup" aria-label={t('period.title')} onKeyDown={move}>
          {PERIODS.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={id === period.id} tabIndex={id === period.id ? 0 : -1} autoFocus={id === period.id}
              className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent"
              onClick={() => { period.choose(id); if (id !== 'own') setOpen(false); }}>
              <span className="grid size-4 shrink-0 place-items-center">{id === period.id && <Check aria-hidden="true" className="size-4" />}</span>
              {t(`period.${id}`)}
            </button>
          ))}
        </div>
        {period.id === 'own' && <div className="mt-1.5 grid gap-2 border-t p-2 pt-2.5">
          <label className="space-y-1 text-muted-foreground text-xs">{t('insights.from')}<DateInput aria-label={t('insights.from')} className="text-foreground" value={period.start} max={period.end} onChange={(start) => period.setOwn({ start })} /></label>
          <label className="space-y-1 text-muted-foreground text-xs">{t('insights.until')}<DateInput aria-label={t('insights.until')} className="text-foreground" value={period.end} min={period.start} onChange={(end) => period.setOwn({ end })} /></label>
          {!period.valid && <p className="text-destructive text-sm">{t(period.tooLong ? 'period.tooLong' : 'insights.invalidRange')}</p>}
        </div>}
      </PopoverContent>
    </Popover>
  );
}
