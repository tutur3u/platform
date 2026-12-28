import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Repeat } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { parseRepeat, repeatOf, type Rule, ruleText, WEEKDAYS } from '../../domain/repeat';
import { readRepeat, type RepeatFound } from '../../domain/repeat-words';
import { api } from '../api';
import { useI18n } from '../i18n';
import { dateLocale } from '../lib/dates';
import { repeatChanges, repeatWords } from '../lib/repeat-text';
import type { StoredRecord } from '../types';
import { useDates } from './date-text';

const today = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/** Repeats as words. `what` also works for a rule that has no day yet. */
export function useRepeats() {
  const { t, language } = useI18n();
  const what = (value: unknown, day?: string) => { const repeat = parseRepeat(value); return repeat ? repeatWords(repeat, t, language, repeat.start ?? day) : String(value ?? ''); };
  return {
    what,
    /** To write in. */
    typed: (value: unknown) => { const repeat = parseRepeat(value); return repeat ? repeatWords(repeat, t, language, repeat.start, true) : String(value ?? ''); },
    sentence: (value: unknown) => (parseRepeat(value) ? t('repeat.sentence', { what: what(value) }) : String(value ?? '')),
    /** With the days that were skipped or moved, so two versions never read the same. */
    full: (value: unknown) => {
      const repeat = repeatOf(value);
      return repeat ? [t('repeat.sentence', { what: what(value) }), ...repeatChanges(repeat, t, language)].join(' · ') : String(value ?? '');
    },
  };
}

/** "Repeats every 2 weeks, next 5 Jan 2027". The server counts the days; a task's next day is its due date. */
export function RepeatText({ value, record }: { value: string; record?: StoredRecord }) {
  const { t } = useI18n();
  const repeats = useRepeats();
  const dates = useDates();
  const event = record?.collectionId === 'default-events';
  const query = useQuery({
    queryKey: ['related', 'repeat', value, today()], enabled: event,
    queryFn: () => api<{ day: string | null; time: string | null }>(`/api/repeats/next?value=${encodeURIComponent(value)}`),
  });
  const task = record && !event && record.data.done !== true ? record.data.due_date : null;
  const next = event ? query.data?.day : typeof task === 'string' && task >= today() ? task : undefined;
  return <span>{repeats.sentence(value)}{next ? `, ${t('repeat.next', { when: dates.full(next) })}${query.data?.time ? `, ${query.data.time}` : ''}` : event && query.data ? `, ${t('repeat.none')}` : ''}</span>;
}

/** Why a repeat in words cannot simply be used. */
export function RepeatNote({ ask, options }: Pick<RepeatFound, 'ask' | 'options'>) {
  const { t } = useI18n();
  const times = options?.[0]?.times ?? 0;
  if (ask === 'days') return t(options?.[0]?.freq === 'WEEKLY' ? 'repeat.which.days' : 'repeat.which.dates', { times });
  return t(ask === 'lunar' ? 'repeat.lunar' : ask === 'solar' ? 'repeat.solar' : ask === 'limit' ? 'repeat.limit' : ask === 'day' ? 'repeat.whichDay' : 'repeat.which');
}

/** Buttons for each thing an unclear repeat could mean. */
export function RepeatChoices({ found, day, disabled, onPick, onDays }: { found: Pick<RepeatFound, 'options'>; day?: string; disabled?: boolean; onPick: (rule: string) => void; onDays?: (times: number) => void }) {
  const { t } = useI18n();
  const repeats = useRepeats();
  return found.options?.map(({ rule, times, freq }) => {
    const pick = rule ? () => onPick(rule) : onDays && freq === 'WEEKLY' ? () => onDays(times!) : undefined;
    return pick && <Button key={rule ?? times} type="button" size="sm" variant="outline" className="h-auto min-h-7 max-w-full whitespace-normal px-2.5 py-1 text-left" disabled={disabled} onClick={pick}>{rule ? repeats.what(rule, day) : t('repeat.which.days', { times: times! })}</Button>;
  });
}

const isClear = (found: RepeatFound) => Boolean(found.rule) && (!found.ask || found.ask === 'day');
const unclear = (typed: string) => { const found = readRepeat(typed, today()); return found && !isClear(found) ? found : null; };

/** Takes a repeat in words, shows how it was understood and asks when it is unclear. What stays unclear is refused on saving. */
export function RepeatInput({ id, value, label, day, compact, autoFocus, onChange, onBlur, onKeyDown }: {
  id?: string; value: string; label?: string;
  /** The day of the record, which says when "monthly" is. */
  day?: string;
  /** In a table cell: without the lines below. */
  compact?: boolean; autoFocus?: boolean;
  onChange: (value: string) => void; onBlur?: () => void; onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const { t, language } = useI18n();
  const repeats = useRepeats();
  const hint = useId();
  const [saved] = useState(value);
  const [text, setText] = useState(() => (value ? repeats.typed(value) : ''));
  const [asked, setAsked] = useState<RepeatFound | null>(() => (parseRepeat(value) ? null : unclear(value)));
  const [picking, setPicking] = useState(false);
  const rule = parseRepeat(value);
  const use = (next: string) => {
    const [before, after] = [repeatOf(saved), parseRepeat(next)];
    // The same rule keeps the days that were skipped or moved.
    onChange(before && after && ruleText(before) === ruleText(after) ? saved : next);
  };
  const type = (typed: string) => {
    setText(typed);
    setPicking(false);
    const found = readRepeat(typed, today());
    setAsked(unclear(typed));
    if (found?.rule && isClear(found)) use(found.rule);
    else onChange(typed.trim());
  };
  const pick = (next: string) => { setAsked(null); setText(repeats.typed(next)); use(next); };
  const wrong = text.trim() !== '' && !rule;
  const input = <Input id={id} aria-label={label} aria-describedby={compact ? undefined : hint} aria-invalid={wrong || undefined} autoFocus={autoFocus} className={compact ? 'h-8 min-w-40' : undefined}
    value={text} placeholder={t('repeat.placeholder')} onBlur={onBlur} onKeyDown={onKeyDown} onChange={(event) => type(event.target.value)} />;
  if (compact) return input;
  const weekly = rule?.freq === 'WEEKLY' && !rule.positions.length ? rule : null;
  return (
    <div className="space-y-1.5">
      {input}
      {!text.trim() && <div className="flex flex-wrap gap-1">{['FREQ=DAILY', 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', 'FREQ=MONTHLY;INTERVAL=3', 'FREQ=YEARLY'].map((item) => (
        <Button key={item} type="button" size="sm" variant="outline" className="h-7 px-2.5" onClick={() => pick(item)}>{repeats.what(item)}</Button>))}</div>}
      <div id={hint} aria-live="polite" className="space-y-1.5 text-muted-foreground text-xs">
        <p>{note()}</p>
        {asked?.ask === 'meaning' ? <div className="flex flex-wrap gap-1"><RepeatChoices found={asked} day={day} onPick={pick} onDays={() => { setPicking(true); setAsked(null); }} /></div>
          : asked?.ask === 'solar' && asked.rule && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" onClick={() => pick(asked.rule!)}>{t('repeat.solarDay', { n: parseRepeat(asked.rule)?.monthDays[0] ?? 1 })}</Button>}
      </div>
      {(weekly || picking || (asked?.ask === 'days' && asked.options?.[0]?.freq === 'WEEKLY')) && <Days rule={weekly} day={rule?.start ?? day} locale={dateLocale(language)} onChange={(days) => pick(ruleText({ ...(weekly ?? { freq: 'WEEKLY', interval: 1, monthDays: [], months: [], positions: [] }), days }))} />}
    </div>
  );

  function note(): ReactNode {
    if (asked) return <RepeatNote {...asked} />;
    if (picking && !rule) return t('repeat.week');
    if (!rule) return t(wrong ? 'repeat.unclear' : 'repeat.hint');
    const open = !rule.start && !rule.days.length && !rule.monthDays.length && !['MINUTELY', 'HOURLY', 'DAILY'].includes(rule.freq);
    return <>{t('repeat.sentence', { what: repeats.what(value, day) })}{open && !day && `. ${t('repeat.fromDate')}`}</>;
  }
}

/** In a form where few things repeat: one small button until it is wanted. */
export function RepeatFold(props: { value: string; day?: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(props.value !== '');
  if (!open) return <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={() => setOpen(true)}><Repeat aria-hidden="true" />{t('field.repeat')}</Button>;
  return <div className="grid w-full gap-2"><Label htmlFor={id}>{t('field.repeat')}</Label><RepeatInput id={id} autoFocus={!props.value} {...props} /></div>;
}

/** What a repeating task from someone's words is called and how often it comes, before it is made. */
export function RepeatTask({ title, value, disabled, onSave }: { title: string; value: string; disabled: boolean; onSave: (title: string, repeat: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(title);
  const [repeat, setRepeat] = useState(value);
  const ready = name.trim() !== '' && parseRepeat(repeat) !== null;
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setName(title); setRepeat(value); } }}>
      <PopoverTrigger asChild><Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={disabled}>{t('repeat.edit')}</Button></PopoverTrigger>
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <form aria-label={t('repeat.editTask')} className="space-y-3" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!ready) return; setOpen(false); onSave(name.trim(), repeat); }}>
          <div className="space-y-1.5"><Label htmlFor={`${id}-title`}>{t('repeat.taskTitle')}</Label><Input id={`${id}-title`} required maxLength={2000} value={name} placeholder={t('repeat.taskTitle')} onChange={(event) => setName(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor={id}>{t('field.repeat')}</Label><RepeatInput id={id} value={repeat} onChange={setRepeat} /></div>
          <Button type="submit" size="sm" className="w-full" disabled={!ready}>{t('repeat.addTask')}</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** The answers to a repeat found in words. Only a clear one can be used as it is. */
export function RepeatAnswers({ found, day, busy, use, children }: { found: Pick<RepeatFound, 'rule' | 'ask' | 'options'>; day?: string; busy: boolean; use: (rule: string) => void;
  /** To edit it first. */
  children: ReactNode }) {
  const { t } = useI18n();
  const { rule, ask } = found;
  const label = !ask ? t('repeat.use') : ask === 'day' ? t('repeat.fromToday') : ask === 'solar' ? t('repeat.solarDay', { n: parseRepeat(rule)?.monthDays[0] ?? 1 }) : null;
  return <>
    {rule && label && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy} onClick={() => use(rule)}>{label}</Button>}
    {(ask === 'meaning' || ask === 'days') && <RepeatChoices found={found} day={day} disabled={busy} onPick={use} />}
    {ask !== 'lunar' && children}
  </>;
}

function Days({ rule, day: from, locale, onChange }: { rule: Rule | null; day?: string; locale: string; onChange: (days: string[]) => void }) {
  const { t } = useI18n();
  // A rule without days falls on the weekday it counts from.
  const chosen: string[] = rule?.days.length ? rule.days : rule && from ? [WEEKDAYS[(new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7]!] : [];
  const name = (index: number, weekday: 'long' | 'short') => new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(Date.UTC(2024, 0, 1 + index));
  return (
    <div role="group" aria-label={t('repeat.week')} className="flex flex-wrap gap-1">
      {WEEKDAYS.map((day, index) => {
        const on = chosen.includes(day);
        return <Button key={day} type="button" size="sm" variant={on ? 'secondary' : 'outline'} aria-pressed={on} aria-label={name(index, 'long')} title={name(index, 'long')} className="h-7 min-w-9 px-2"
          onClick={() => onChange(WEEKDAYS.filter((item) => (item === day ? !on : chosen.includes(item))))}>{name(index, 'short')}</Button>;
      })}
    </div>
  );
}
