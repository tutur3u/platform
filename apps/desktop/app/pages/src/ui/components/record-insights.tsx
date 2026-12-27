import { useQuery } from '@tanstack/react-query';
import { CalendarClock, CircleCheck, GitCompareArrows, History, Hourglass, MessageSquare, Moon, PencilLine, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId, useState } from 'react';
import { type Evidence, type Guidance, type Insight, INSIGHTS_SHOWN } from '../../guidance/types';
import type { GuidanceActions } from '../guidance-api';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { scrollBehavior } from './conversation-preferences';
import { DateText, useDates } from './date-text';
import { useValueText } from './field-value';
import { SetDate, Small } from './record-guidance-row';

const ICONS = { clash: GitCompareArrows, changed: PencilLine, order: CalendarClock, waiting: Hourglass, moved: History, wrapped: CircleCheck, quiet: Moon };
const VALUE = 60;
const cut = (value: string) => value.length > VALUE ? `${value.slice(0, VALUE).trimEnd()}…` : value;

/**
 * Which insights may show, three at most. One that is being read stays until it is no longer true or was answered. What arrives while the record is being read waits behind a button, so nothing moves. What
 * follows from an answer of the person shows at once, as they are looking at it.
 */
export function useShown(data: Pick<Guidance, 'insights'> | undefined, answers: number, late: boolean) {
  const [seen, setSeen] = useState<{ data: typeof data; keys: string[]; answers: number }>();
  const all = data?.insights.slice(0, INSIGHTS_SHOWN).map(({ key }) => key) ?? [];
  const now = !data || seen?.data === data ? seen
    : { data, keys: !seen ? late ? [] : all : seen.answers === answers ? seen.keys : all, answers };
  if (now !== seen) setSeen(now);
  const shown = data?.insights.filter(({ key }) => now!.keys.includes(key)) ?? [];
  return { shown, waiting: all.filter((key) => !now!.keys.includes(key)).length, showAll: () => setSeen({ data, keys: all, answers }) };
}

/** Goes to a part of the open record that shows what an insight rests on. */
function showPart(from: HTMLElement, part: 'facts' | 'timeline') {
  const place = from.closest('[data-record-scroll]')?.querySelector<HTMLElement>(`[data-record-part="${part}"]`);
  place?.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
  place?.focus({ preventScroll: true });
}

/** One insight: what was found, why, how sure that is, and what can be done. Nothing changes without a press. */
export function InsightRow({ insight, record, collection, title, guidance, onOpen }: {
  insight: Insight; record: StoredRecord; collection: Collection; title: string; guidance: GuidanceActions; onOpen: (target: LinkedRecord) => void;
}) {
  const { t, language, fieldLabel, optionLabel } = useI18n();
  const dates = useDates();
  const text = useValueText();
  const id = useId();
  const [open, setOpen] = useState(false);
  const collections = useQuery(collectionsQuery).data;
  const { apply, busy } = guidance;
  const { kind, record: other, evidence, n, days, date } = insight;
  const target = other ?? { id: record.id, collectionId: collection.id, title };
  const owner = other ? collections?.find((item) => item.id === other.collectionId) : collection;
  const field = owner?.fields.find((item) => item.key === insight.field);
  const label = owner && field ? fieldLabel(owner, field) : insight.label ?? '';
  const name = target.title || t('records.untitled');
  /** A stored value of the field, as it is read everywhere else. Dates stay short, as several of them stand in one sentence. */
  const read = (value = '') => cut((field?.type === 'date' ? dates.exact(value) : field && text(owner, field, value)) || value);
  const status = insight.value ? optionLabel(owner, insight.value) : '';
  const [first] = evidence;
  const when = date ? dates.exact(date) : first?.at ? dates.exact(first.at) : '';
  const values = {
    n, label, field: label, value: status, days: days ?? 0, when, title: name, last: first?.date ? dates.exact(first.date) : '',
    by: first?.by ? t(`insight.by.${first.by}`) : '', from: read(first?.from), to: read(first?.to),
    values: new Intl.ListFormat(language, { type: 'conjunction' }).format(evidence.map(({ value }) => `“${read(value)}”`)),
  };
  const found = t(kind === 'order' && n === 1 ? 'insight.order.one' : kind === 'waiting' && insight.least ? 'insight.waiting.least' : `insight.${kind}`, values);
  const event = kind === 'moved' && target.collectionId === 'default-events';
  const why = [event ? t('insight.moved.event', values) : t(kind === 'clash' && n > 2 ? 'insight.clash.many' : `insight.${kind}.why`, values), kind === 'quiet' && days && t(days === 1 ? 'insight.quiet.daily' : 'insight.quiet.usual', values)].filter(Boolean).join(' ');
  const Icon = ICONS[kind];
  const small = (children: ReactNode, onClick: (from: HTMLElement) => void, props: { name?: string; variant?: 'outline' | 'ghost'; expanded?: boolean } = {}) => (
    <Button type="button" size="sm" variant={props.variant ?? 'outline'} className="h-7 px-2" disabled={busy && props.expanded === undefined} aria-label={props.name}
      aria-expanded={props.expanded} aria-controls={props.expanded === undefined ? undefined : `${id}-why`} onClick={(event) => onClick(event.currentTarget)}>{children}</Button>
  );
  const { field: key, finish } = insight;
  const keys = [insight.state];
  return (
    <li className="flex items-start gap-2 py-2">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-1.5 [overflow-wrap:anywhere]">
        <div className="space-y-0.5">
          {other && <button type="button" onClick={() => onOpen(other)} className="rounded-sm text-left font-medium hover:underline">{name}</button>}
          <p className={other ? '' : 'font-medium'}>{found}</p>
          <p className="text-muted-foreground text-xs">{why}</p>
          <p className="text-xs">{t('insight.next', { what: t(`insight.${kind}.next`) })}</p>
        </div>
        {open && <div id={`${id}-why`} className="space-y-1.5 rounded-md bg-muted/50 p-2 text-xs">
          <p>{t(event ? 'insight.moved.eventSure' : `insight.${kind}.sure`)}</p>
          <ul className="space-y-1">{evidence.map((item, index) => <li key={index}><Shown kind={kind} item={item} read={read} onOpen={onOpen} /></li>)}</ul>
          {!other && ['changed', 'waiting', 'moved'].includes(kind) && <button type="button" onClick={(event) => showPart(event.currentTarget, 'timeline')} className="rounded-sm underline underline-offset-2">{t('insight.timeline')}</button>}
        </div>}
        <div className="flex flex-wrap items-center gap-1">
          {kind === 'clash' && small(t('insight.facts'), (from) => showPart(from, 'facts'))}
          {finish && key && small(t('insight.finish', { value: optionLabel(owner, finish) }), () => apply({ do: 'set', record: target.id, field: key, value: finish, keys }, t('insight.finished', { value: optionLabel(owner, finish) })))}
          {(kind === 'moved' || kind === 'order') && key && field && key !== 'start_date' && <SetDate value={date} label={t('insight.setDate')} disabled={busy} onSave={(value) => { if (value !== date) apply({ do: 'set', record: target.id, field: key, value, keys }, t('guidance.dateSet')); }} />}
          {small(t('insight.task'), () => apply({ do: 'task', title: t(`insight.${kind}.do`, values), keys }, t('guidance.taskAdded')), { name: `${t('insight.task')}: ${name}, ${found}` })}
          {small(t('insight.why'), () => setOpen(!open), { variant: 'ghost', expanded: open, name: `${t('insight.why')}: ${name}, ${found}` })}
          <Small label={`${t('guidance.ask')}: ${name}, ${found}`} hint={t('guidance.askHint')} onClick={() => guidance.ask(t('insight.ask', { title: name, found: `${found}.` }))}><MessageSquare aria-hidden="true" /></Small>
        </div>
      </div>
      <Small label={`${t('insight.dismiss')}: ${name}, ${found}`} hint={t('insight.dismiss')} disabled={busy} onClick={() => guidance.dismissForGood(insight.key)}><X aria-hidden="true" /></Small>
    </li>
  );
}

/** One thing it rests on, with its date and a way to the record that shows it. */
function Shown({ kind, item, read, onOpen }: { kind: Insight['kind']; item: Evidence; read: (value?: string) => string; onOpen: (target: LinkedRecord) => void }) {
  const { t } = useI18n();
  const dates = useDates();
  const { record, at, date } = item;
  const when = at ? dates.exact(at) : '';
  const link = record && <button type="button" onClick={() => onOpen(record)} className="rounded-sm text-left underline underline-offset-2">{record.title || t('records.untitled')}</button>;
  if (kind === 'clash') return <>“{read(item.value)}” · {link ?? null}{link && ' · '}{t('insight.learned', { source: item.title ?? t(`facts.from.${item.source ?? 'person'}`), when })}</>;
  if (kind === 'changed' || kind === 'moved') return t('insight.move', { when, from: read(item.from), to: read(item.to) });
  if (kind === 'waiting') return t('insight.since', { when });
  if (kind === 'quiet') return <>{t('insight.last', { when })} · {link ?? t('insight.here')}</>;
  return <>{link}{date && <> · <DateText value={date} /></>}</>;
}
