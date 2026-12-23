import { useNavigate } from '@tanstack/react-router';
import {
  AlarmClock, Cake, CalendarClock, CalendarDays, Check, CircleDashed, CopyCheck, Hourglass, Link2, ListChecks, ListPlus, MessageSquare, Repeat, SkipForward, SquarePen, Unlink, Waypoints, X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DateInput } from './date-input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type ReactNode, useId, useState } from 'react';
import { plainText } from '../../domain/plain-text';
import { dayOfRecord } from '../../domain/repeat';
import type { Fact } from '../../guidance/types';
import type { GuidanceActions } from '../guidance-api';
import { useI18n } from '../i18n';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { BirthdayText, useBirthdays } from './birthday';
import { showDate } from '../lib/dates';
import { DateText, useDates } from './date-text';
import { RepeatAnswers, RepeatNote, RepeatTask, RepeatText, useRepeats } from './repeat';

const ICONS = {
  birthday: Cake, birth: Cake, repeats: Repeat, repeat: Repeat, rhythm: Repeat, overdue: AlarmClock, soon: CalendarClock, open: ListChecks, leftover: CircleDashed, stale: Hourglass, link: Link2, duplicate: CopyCheck,
  verify: Unlink, near: Waypoints, similar: Waypoints, empty: SquarePen,
};
const today = () => { const now = new Date(); return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

/** One fact, why it is here and what can be done about it. */
export function FactRow({ fact, record, collection, title, guidance, onOpen, onEdit }: {
  fact: Fact; record: StoredRecord; collection: Collection; title: string; guidance: GuidanceActions;
  onOpen: (target: LinkedRecord) => void; onEdit: (field: string, value?: string) => void;
}) {
  const { t, fieldLabel } = useI18n();
  const birthdays = useBirthdays();
  const repeats = useRepeats();
  const navigate = useNavigate();
  const { apply, busy } = guidance;
  const { kind, record: other } = fact;
  const target = other ?? { id: record.id, collectionId: collection.id, title };
  const own = collection.fields.find((item) => item.key === fact.field);
  const field = own ? fieldLabel(collection, own) : '';
  const name = target.title || t('records.untitled');
  const act = (label: string, onClick: () => void) => <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={busy} onClick={onClick}>{label}</Button>;
  const review = (which: 'duplicate' | 'verify') => () => void navigate({ to: '/graph', search: { view: 'links', review: which } });
  const task = (text: string) => <Small label={t('guidance.addTask')} disabled={busy} onClick={() => apply({ do: 'task', title: text, keys: [fact.key] }, t('guidance.taskAdded'))}><ListPlus aria-hidden="true" /></Small>;
  // One day of a repeat: the rest of the series stays.
  const one = fact.value && fact.date && kind !== 'birthday' ? { do: 'repeat' as const, record: target.id, at: fact.date } : null;
  const change = one && <>
    <Small label={`${t('repeat.skip')}: ${name}`} hint={t('repeat.skip')} disabled={busy} onClick={() => apply({ ...one, act: 'skip' }, t('repeat.skipped'))}><SkipForward aria-hidden="true" /></Small>
    <SetDate value={fact.date} icon label={t('repeat.move')} disabled={busy} onSave={(to) => { if (to !== one.at) apply({ ...one, act: 'move', to }, t('repeat.moved')); }} />
  </>;
  // A task or event repeats itself. Words anywhere else become a task linked to them.
  const addRepeat = (label: string, repeat: string) => apply({ do: 'task', title: label, repeat, keys: [fact.key] }, t('guidance.taskAdded'));
  const useRepeat = (value: string) => (fact.field ? apply({ do: 'set', record: record.id, field: fact.field, value }, t('repeat.saved')) : addRepeat(fact.label ?? title, value));
  const phrase = (fact.ask !== 'meaning' && fact.value) || fact.reason || '';
  const offer = kind === 'repeat' && (
    <RepeatAnswers found={{ rule: fact.value, ask: fact.ask, options: fact.options }} day={dayOfRecord(collection.id, record.data)} busy={busy} use={useRepeat}>
      {fact.field ? act(t('repeat.edit'), () => onEdit(fact.field!, phrase)) : <RepeatTask title={fact.label ?? title} value={phrase} disabled={busy} onSave={addRepeat} />}
    </RepeatAnswers>
  );
  const setDate = fact.field && (kind === 'overdue' || kind === 'soon' || kind === 'open') && (
    <SetDate value={fact.date} icon={fact.task} disabled={busy} onSave={(value) => apply({ do: 'set', record: target.id, field: fact.field!, value }, t('guidance.dateSet'))} />
  );
  const finish = fact.task && act(t('guidance.markDone'), () => apply({ do: 'set', record: target.id, field: 'done', value: true }, t('guidance.markedDone', { name })));
  const heading = kind === 'birthday' ? t('field.birthday') : kind === 'repeats' ? t('repeat.event') : kind === 'repeat' || kind === 'rhythm' ? (fact.value && !fact.ask ? t('repeat.offer', { what: repeats.what(fact.value, dayOfRecord(collection.id, record.data)) }) : t('repeat.offerOpen')) : kind === 'birth' ? t('guidance.birth', { day: birthdays.day(fact.value) }) : kind === 'stale' ? t('guidance.stale') : kind === 'empty' ? t('guidance.empty', { field }) : other ? name : t('guidance.itself');
  const actions = kind === 'repeat' ? offer : kind === 'rhythm' ? act(t('repeat.addNext'), () => apply({ do: 'again', like: target.id, title: fact.label!, repeat: fact.value!, keys: [fact.key] }, t(target.collectionId === 'default-events' ? 'repeat.eventAdded' : 'guidance.taskAdded'))) : kind === 'birthday' ? act(t('guidance.addTask'), () => apply({ do: 'task', title: t('guidance.task.birthday', { title }), due: fact.date, keys: [fact.key] }, t('guidance.taskAdded')))
    : kind === 'birth' ? act(t('guidance.useBirth'), () => apply({ do: 'set', record: record.id, field: fact.field!, value: fact.value! }, t('guidance.birthSaved')))
    : kind === 'stale' ? <>{act(t('guidance.stillCorrect'), () => apply({ do: 'set', record: record.id, field: fact.field!, value: today() }, t('guidance.confirmed')))}{task(t('guidance.task.stale', { title }))}</>
    : kind === 'empty' ? <>{act(t('guidance.fill'), () => onEdit(fact.field!))}{task(t('guidance.task.empty', { field, title }))}</>
      : kind === 'link' ? act(t('relationships.save'), () => apply({ do: 'review', key: fact.key }, t('relationships.linked', { name })))
        : kind === 'near' || kind === 'similar' ? act(t('relationships.save'), () => apply({ do: 'link', target: target.id }, t('relationships.linked', { name })))
          : kind === 'duplicate' || kind === 'verify' ? act(t(kind === 'verify' ? 'guidance.check' : 'review.compare'), review(kind))
            : <>{finish}{change || setDate}</>;
  return (
    <GuidanceRow icon={ICONS[kind]} late={kind === 'overdue'} name={heading} heading={other && kind !== 'rhythm' && kind !== 'stale' && kind !== 'birth'
      ? <button type="button" onClick={() => onOpen(other)} className="text-left font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring">{heading}</button> : <span className="font-medium">{heading}</span>}
      why={<Why fact={fact} record={record} onOpen={onOpen} />} busy={busy} onDismiss={() => guidance.dismiss(fact.key)}
      onAsk={() => guidance.ask(kind === 'repeat' ? t('repeat.ask', { title }) : kind === 'rhythm' ? t('repeat.ask.rhythm', { title: fact.label ?? title }) : field && kind !== 'overdue' && kind !== 'soon' ? t('guidance.ask.field', { field, title }) : other ? t('guidance.ask.other', { name, title }) : t('guidance.question.open', { title }))}>
      {actions}
    </GuidanceRow>
  );
}

function Why({ fact, record: own, onOpen }: { fact: Fact; record: StoredRecord; onOpen: (target: LinkedRecord) => void }) {
  const { t } = useI18n();
  const { kind, date, n = 0, of = 0 } = fact;
  if (kind === 'birthday') return <BirthdayText value={fact.value!} />;
  if (kind === 'repeats') return <RepeatText value={fact.value!} record={own} />;
  if (kind === 'repeat') return <>{t('repeat.from', { phrase: fact.reason ?? '' })}{fact.ask && <><br /><RepeatNote ask={fact.ask} options={fact.options} /></>}{!fact.field && fact.value && !fact.ask && <><br />{t('repeat.asTask', { title: fact.label ?? '' })}</>}</>;
  if (kind === 'rhythm') return <RhythmWhy fact={fact} onOpen={onOpen} />;
  if (kind === 'birth') {
    const { record } = fact;
    if (!record) return t('guidance.birthNote', { text: plainText(fact.reason ?? '') });
    return <>{t('guidance.birthEvent')} <button type="button" onClick={() => onOpen(record)} className="text-left underline focus-visible:ring-2 focus-visible:ring-ring">{record.title}</button></>;
  }
  if (kind === 'stale') return <><Dated text="guidance.staleWhy" date={date!} />{n > 0 && ` ${t('guidance.staleSince', { n })}`}</>;
  if (kind === 'empty') return t('guidance.emptyWhy', { n, of });
  if (kind === 'near') return t('guidance.nearWhy', { n });
  if (kind === 'similar') return t(fact.via === 'embedding' ? 'related.byMeaning' : 'related.byWords');
  if (kind === 'leftover') return t('guidance.leftoverWhy');
  if (kind === 'link' || kind === 'duplicate' || kind === 'verify') return <>{t(`guidance.${kind}Why`, { label: fact.label || t('graph.directEdgeUnlabelled') })} {plainText(fact.reason ?? '')}</>;
  return date ? <Dated text="guidance.due" date={date} /> : t('guidance.noDate');
}

/** The days a rhythm was seen on, each with its record, and what accepting it adds. */
function RhythmWhy({ fact, onOpen }: { fact: Fact; onOpen: (target: LinkedRecord) => void }) {
  const { t, language } = useI18n();
  const repeats = useRepeats();
  const dates = useDates();
  const { days = [], record, label = '' } = fact;
  const [before, after] = t('repeat.seen', { days: '\n' }).split('\n');
  return <>
    {fact.missed && <>{t('repeat.usually', { what: repeats.what(fact.value), when: dates.full(fact.date!) })}<br /></>}
    {before}{days.map((item, index) => <span key={item.record.id}>{index > 0 && ', '}<button type="button" title={item.record.title} onClick={() => onOpen(item.record)} className="underline focus-visible:ring-2 focus-visible:ring-ring">{showDate(item.date, language)}</button></span>)}{after}<br />
    {t(record?.collectionId === 'default-events' ? 'repeat.asEvent' : 'repeat.asTask', { title: label })}
  </>;
}

export function Dated({ text, date }: { text: 'guidance.staleWhy' | 'guidance.due'; date: string }) {
  const { t } = useI18n();
  const [before, after] = t(text, { when: '\n' }).split('\n');
  return <>{before}<DateText value={date} />{after}</>;
}

/** The shape every line has, whichever origin it comes from. */
export function GuidanceRow({ icon: Icon, late, wide, name, heading, why, busy, children, onAsk, onDismiss }: {
  icon: typeof AlarmClock; late?: boolean;
  /** A longer reason, with the actions below it. */
  wide?: boolean; name: string; heading: ReactNode; why: ReactNode; busy: boolean; children?: ReactNode; onAsk: () => void; onDismiss: () => void;
}) {
  const { t } = useI18n();
  return (
    <li className="flex items-start gap-2 py-1.5">
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${late ? 'text-destructive' : 'text-muted-foreground'}`} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <div className={`[overflow-wrap:anywhere] ${wide ? 'basis-full' : 'min-w-40 flex-1'}`}>
          {heading}
          <p className="text-muted-foreground text-xs">{why}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {children}
          <Small label={`${t('guidance.ask')}: ${name}`} hint={t('guidance.ask')} onClick={onAsk}><MessageSquare aria-hidden="true" /></Small>
          <Small label={`${t('mind.later')}: ${name}`} hint={t('mind.later')} disabled={busy} onClick={onDismiss}><X aria-hidden="true" /></Small>
        </div>
      </div>
    </li>
  );
}

export function Small({ label, hint = label, disabled, onClick, children }: { label: string; hint?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <Button type="button" size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label={label} title={hint} disabled={disabled} onClick={onClick}>{children}</Button>;
}

export function SetDate({ value, icon, label, disabled, onSave }: {
  value?: string;
  /** Beside another main action. */
  icon?: boolean; label?: string; disabled: boolean; onSave: (value: string) => void }) {
  const { t } = useI18n();
  const name = label ?? t('guidance.setDate');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(value ?? today());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{icon
        ? <Button type="button" size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label={name} title={name} disabled={disabled}><CalendarDays aria-hidden="true" /></Button>
        : <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" disabled={disabled}>{name}</Button>}</PopoverTrigger>
      <PopoverContent align="end" className="w-60">
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!date) return; setOpen(false); onSave(date); }}>
          <label htmlFor={id} className="block font-medium text-xs">{t('guidance.newDate')}</label>
          <DateInput id={id} required value={date} onChange={setDate} />
          <Button type="submit" size="sm" className="w-full"><Check aria-hidden="true" />{t('app.save')}</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
