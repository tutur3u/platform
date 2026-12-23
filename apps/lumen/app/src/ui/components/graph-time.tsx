import { History, Pause, Play, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Slider } from '@tuturuuu/ui/slider';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';
import { dateLocale } from '../lib/dates';
import type { useRelationshipFrame } from '../relationship-frame';
import { DateTimeInput } from './date-input';
import { useDates } from './date-text';
import { ROW_BUTTON, tip } from './graph-row';

function asLocal(value: number) {
  const date = new Date(value);
  return new Date(value - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The map at another moment, behind one button that names the day while it is not now. */
export function GraphTime({ history, paused, latest, compact }: {
  /** In the row over the full-screen graph, where the day gives way when space is short. */
  compact?: boolean;
  paused?: boolean; history: ReturnType<typeof useRelationshipFrame>;
  /** Titles of the records that changed last at that time. */
  latest: string[];
}) {
  const { t, language, errorMessage } = useI18n();
  const dates = useDates();
  const { query, present, at, since, setAt, setSince } = history;
  const [playing, setPlaying] = useState(false);
  const minimum = Math.min(query.data?.start ?? present, present);
  const value = at ?? present;
  const span = Math.max(1, present - minimum);
  const past = at !== undefined || since !== undefined;
  useEffect(() => {
    if (!playing || paused) return;
    const timer = setInterval(() => {
      const next = Math.min(present, value + Math.max(1, Math.round(span / 14)));
      setAt(next);
      if (next >= present) setPlaying(false);
    }, 650);
    return () => clearInterval(timer);
  }, [playing, paused, present, setAt, span, value]);

  const changes = query.data?.edges ?? [];
  const count = (state: string) => changes.filter((edge) => edge.state === state).length;
  const time = dates.full(value, 'minutes');
  const thisYear = new Date(value).getFullYear() === new Date(present).getFullYear();
  const day = new Date(value).toLocaleDateString(dateLocale(language), { day: 'numeric', month: 'short', ...(!thisYear && { year: 'numeric' }) });
  const back = () => { setPlaying(false); setAt(undefined); setSince(undefined); };
  return (
    <div role="group" aria-label={t('graph.time')} className="flex shrink-0 items-center">
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant={past ? 'secondary' : compact ? 'ghost' : 'outline'} size={past ? 'default' : 'icon'} aria-label={past ? t('graph.asOf', { date: day }) : t('graph.time')} {...tip(compact, t('graph.time'))}
            className={cn(compact && ROW_BUTTON, past && (compact ? '@min-[56rem]:w-auto @min-[56rem]:rounded-e-none! @min-[56rem]:ps-3 @min-[56rem]:pe-2' : 'rounded-e-none! pe-2'))}>
            <History aria-hidden="true" />{past && <span className={cn('tabular-nums', compact && '@max-[56rem]:sr-only')}>{t('graph.asOf', { date: day })}</span>}</Button>
        </PopoverTrigger>
        <PopoverContent align="end" collisionPadding={8} aria-label={t('graph.time')} className="w-[min(22rem,calc(100vw-1rem))] space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-sm tabular-nums">{time}</p>
            <Button type="button" size="sm" variant="outline" className="h-8" disabled={!past} onClick={back}>{t('graph.now')}</Button>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled={span < 2} title={t(playing ? 'history.pause' : 'history.play')} aria-label={t(playing ? 'history.pause' : 'history.play')}
              onClick={() => { if (!playing && value === present) setAt(minimum); setPlaying(!playing); }}>
              {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </Button>
            <TimeSlider min={minimum} max={present} value={Math.max(minimum, value)} label={t('history.relationships')} text={time} onChange={(next) => { setPlaying(false); setAt(next); }} />
          </div>
          <div className="space-y-2">
            <DateField label={t('data.asOf')} value={value} onChange={(next) => { if (next !== undefined) { setPlaying(false); setAt(Math.max(minimum, Math.min(next, present))); } }} />
            <DateField label={t('history.compareFrom')} value={since} onChange={(next) => {
              setSince(next === undefined ? undefined : Math.min(next, value));
              if (at === undefined && next !== undefined) setAt(present);
            }} />
          </div>
          {past && <p className="flex flex-wrap gap-x-3 text-sm tabular-nums">
            <span>{t('history.linksAt', { n: changes.length - count('removed') })}</span>
            {since !== undefined && <><span className="text-success">{t('history.added', { n: count('added') })}</span><span className="text-destructive">{t('history.removed', { n: count('removed') })}</span></>}
          </p>}
          {latest.length > 0 && <p className="line-clamp-3 text-muted-foreground text-xs">{t('graph.lastChanged', { names: latest.join(' · ') })}</p>}
          {query.error && <p role="alert" className="text-destructive text-xs">{errorMessage(query.error)}</p>}
        </PopoverContent>
      </Popover>
      {past && <Button type="button" variant="secondary" size="icon" className={cn('w-8 rounded-s-none! border-s', compact && 'h-8 @max-[56rem]:hidden')} aria-label={t('graph.backToNow')} {...tip(compact, t('graph.backToNow'))} onClick={back}><X aria-hidden="true" /></Button>}
    </div>
  );
}

/** The shared slider takes no name for its handle, so the handle gets one here. */
function TimeSlider({ min, max, value, label, text, onChange }: { min: number; max: number; value: number; label: string; text: string; onChange: (value: number) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handle = frame.current?.querySelector('[role=slider]');
    handle?.setAttribute('aria-label', label);
    handle?.setAttribute('aria-valuetext', text);
  });
  return <div ref={frame} className="min-w-0 flex-1"><Slider className="h-8" min={min} max={max} step={Math.max(1, Math.round((max - min) / 150))} value={[value]} onValueChange={([next]) => { if (next !== undefined) onChange(next); }} /></div>;
}

function DateField({ label, value, onChange }: { label: string; value?: number; onChange: (value?: number) => void }) {
  return (
    <div className="min-w-0 space-y-1 text-xs">
      <span aria-hidden="true" className="text-muted-foreground">{label}</span>
      <DateTimeInput label={label} className="h-8" value={value === undefined ? '' : asLocal(value)} onChange={(next) => onChange(next ? Date.parse(next) : undefined)} />
    </div>
  );
}
