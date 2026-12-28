import { Disclosure, DisclosureTitle } from './disclosure';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MoreHorizontal, Plus } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { isRepeat } from '../../domain/repeat';
import { factValue } from '../../facts/follow';
import { CHECK_DAYS, type Fact, type FactSource, type FactSuggestion, type RecordFacts as Facts } from '../../facts/types';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { dateLocale } from '../lib/dates';
import { recordDrafts, useRecordDraft } from '../lib/record-drafts';
import { isEmpty, sameValue } from '../lib/record-values';
import { useInvalidate } from '../queries';
import type { Collection, RecordData, RecordValue, StoredRecord } from '../types';
import { useDates } from './date-text';
import { FieldInput } from './field-input';
import { FieldValue, useValueText } from './field-value';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './single-line-menu';
import { settles } from '../lib/list-motion';

const OWN = '-';
type Mode = 'add' | 'update' | 'end' | 'dates' | 'remove';
const control = new Set(['mode', 'fact', 'seen', 'was']);
/** Earlier facts shown at first. */
const EARLIER = 20;
const plain = new Set(['longtext', 'relation', 'boolean']);

/** "March 2026" for a month, "2026" for a year, and a day as everywhere else. */
function useFactDate() {
  const { t, language } = useI18n();
  const dates = useDates();
  return (value: string | null, full = false) => {
    if (!value) return t('facts.unknown');
    if (value.length === 4) return value;
    if (value.length === 7) return new Intl.DateTimeFormat(dateLocale(language), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.parse(`${value}-01`));
    return full ? dates.full(value) : dates.exact(value);
  };
}

/** What is known about a record, one piece at a time, with dates, sources and earlier values. */
export function RecordFacts({ record, collection }: { record: StoredRecord; collection: Collection }) {
  const { t, errorMessage, fieldLabel, collectionName } = useI18n();
  const invalidate = useInvalidate();
  const client = useQueryClient();
  const valueText = useValueText();
  const [shown, setShown] = useState(0);
  const key = ['facts', record.id];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => api<Facts>(`/api/records/${record.id}/facts`), refetchOnMount: 'always' });
  // Kept like other unsaved text: closing the panel does not lose it.
  const draftKey = `fact:${record.id}`;
  const { values, base } = useRecordDraft(draftKey);
  const mode = (values.mode ?? null) as Mode | null;
  const set = (name: string, value: RecordValue) => recordDrafts.type(draftKey, name, value, null);
  const open = (next: Mode, fact?: Fact) => {
    leave();
    const dates: RecordData = next === 'dates' && fact ? { from: fact.trueFrom, until: fact.trueUntil } : {};
    recordDrafts.put(draftKey, { base: dates, values: { mode: next, fact: fact?.id ?? null, seen: fact?.updatedAt ?? null, ...dates } });
  };
  // Closing a form with something typed in it can be taken back.
  const leave = () => {
    const kept = recordDrafts.get(draftKey);
    send.reset();
    recordDrafts.drop(draftKey);
    if (Object.keys(values).some((name) => !control.has(name) && !sameValue(values[name], base[name] ?? null)))
      toast(t('record.discarded'), { action: { label: t('app.undo'), onClick: () => recordDrafts.put(draftKey, kept) } });
  };
  const request = {
    mutationFn: ({ path, body }: { path: string; body: object; said?: string }) => api<Facts>(path, { method: 'POST', body }),
    onSuccess: (facts: Facts, { said }: { said?: string }) => { client.setQueryData(key, facts); if (said) toast.success(said); },
    onSettled: () => invalidate(),
  };
  const send = useMutation(request);
  const quick = useMutation({ ...request, onError: (failure) => toast.error(errorMessage(failure)) });
  const act = (fact: Fact, body: object, said?: string) => quick.mutate({ path: `/api/facts/${fact.id}`, body: { ...body, seen: fact.updatedAt }, said });
  const check = (fact: Fact) => quick.mutate({ path: `/api/facts/${fact.id}`, body: { action: 'check', seen: fact.updatedAt } }, {
    onSuccess: (next) => {
      const seen = next.facts.find((item) => item.id === fact.id)?.updatedAt;
      toast.success(t('facts.confirmed'), { action: { label: t('app.undo'), onClick: () => quick.mutate({ path: `/api/facts/${fact.id}`, body: { action: 'check', seen, undo: fact.checkedAt } }) } });
    },
  });
  const answer = (item: FactSuggestion, fact: Fact, given: 'accept' | 'both') =>
    quick.mutate({ path: `/api/facts/${item.id}/answer`, body: { answer: given, seen: item.updatedAt, fact: fact.updatedAt }, said: t(item.says === 'same' ? 'facts.confirmed' : 'facts.saved') });
  const dismiss = (item: FactSuggestion, fact: Fact) => {
    const body = { seen: item.updatedAt, fact: fact.updatedAt };
    quick.mutate({ path: `/api/facts/${item.id}/answer`, body: { ...body, answer: 'decline' } }, {
      onSuccess: () => toast(t('facts.new.dismissed'), { action: { label: t('app.undo'),
        onClick: () => quick.mutate({ path: `/api/facts/${item.id}/answer`, body: { ...body, answer: 'restore' } }) } }),
    });
  };
  const days = useMutation({
    mutationFn: (value: number) => api(`/api/collections/${collection.id}/fact-check`, { method: 'PUT', body: { days: value } }),
    onSettled: () => client.invalidateQueries({ queryKey: ['facts'] }),
    onError: (failure) => toast.error(errorMessage(failure)),
  });
  if (error) return <FactSection><p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p></FactSection>;
  if (!data) return null;

  const { facts } = data;
  const [current, past] = [facts.filter((fact) => fact.state === 'current'), facts.filter((fact) => fact.state !== 'current')];
  const fieldOf = (fact: Fact) => collection.fields.find((field) => field.key === fact.field);
  const nameOf = (fact: Fact) => { const field = fieldOf(fact); return field ? fieldLabel(collection, field) : fact.label; };
  const free = collection.fields.filter((field, index) => index > 0 && !plain.has(field.type) && !isRepeat(collection, field) && !isEmpty(record.data[field.key]) && !current.some((fact) => fact.field === field.key));
  /** The value of the chosen field as it was when the person chose it. What they add is about that one. */
  const seenValue = ({ about, was }: RecordData) => {
    const field = collection.fields.find((item) => item.key === about);
    return field ? valueText(collection, field, field.type === 'number' ? Number(was) : was ?? null) : '';
  };
  const submit = () => {
    const fact = facts.find((item) => item.id === values.fact);
    const dates = { from: values.from ?? null };
    const done = {
      onSuccess: () => recordDrafts.drop(draftKey),
      // It changed while someone was typing: they see the new state first, and may then save again.
      onError: (failure: Error) => {
        if (!(failure instanceof ApiError) || failure.code !== 'fact_changed') return;
        recordDrafts.type(draftKey, 'seen', null, null);
        if (mode === 'add') void api<StoredRecord>(`/api/records/${record.id}`).then(({ data: now }) => set('was', factValue(now[String(values.about)])));
      },
    };
    const said = t(mode === 'remove' ? 'facts.removed' : 'facts.saved');
    if (mode === 'add') {
      const field = values.about && values.about !== OWN ? { field: values.about, value: values.was ?? '' } : { label: values.label ?? '', value: String(values.value ?? '') };
      send.mutate({ path: `/api/records/${record.id}/facts`, said, body: { ...field, ...dates, ...(values.quote ? { quote: values.quote } : {}) } }, done);
    } else if (fact) {
      const body = mode === 'update' ? { action: 'update', value: String(values.value ?? ''), ...dates } : mode === 'end' ? { action: 'end', until: values.until ?? null } : mode === 'remove' ? { action: 'remove' }
        : { action: 'dates', ...dates, ...(fact.state !== 'current' ? { until: values.until ?? null } : {}) };
      send.mutate({ path: `/api/facts/${fact.id}`, said, body: { ...body, seen: values.seen ?? fact.updatedAt } }, done);
    }
  };
  const form = (fact?: Fact) => {
    const field = fact && fieldOf(fact);
    const own = !values.about || values.about === OWN;
    return (
      <FactForm error={send.error && !send.isPending ? errorMessage(send.error) : undefined} busy={send.isPending} onSubmit={submit}
        ready={mode === 'add' ? !own || Boolean(values.label && values.value) : mode !== 'update' || Boolean(values.value)}
        onCancel={leave} submit={mode === 'remove' ? t('facts.remove') : t('app.save')}>
        {(id) => <>
          {mode === 'remove' && <p className="text-sm">{t('facts.removeHelp')}</p>}
          {mode === 'add' && free.length > 0 && <Labelled id={`${id}-about`} label={t('facts.about')}>
            <Select value={String(values.about ?? OWN)} onValueChange={(value) => { set('about', value); set('was', value === OWN ? null : factValue(record.data[value])); }}>
              <SelectTrigger id={`${id}-about`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={OWN}>{t('facts.own')}</SelectItem>{free.map((item) => <SelectItem key={item.key} value={item.key}>{fieldLabel(collection, item)}</SelectItem>)}</SelectContent>
            </Select></Labelled>}
          {mode === 'add' && !own && <p className="text-sm [overflow-wrap:anywhere]">{t('facts.now', { value: seenValue(values) })}</p>}
          {mode === 'add' && own && <>
            <Text id={`${id}-label`} label={t('facts.label')} hint={t('facts.labelHint')} value={values.label} max={120} onChange={(value) => set('label', value)} />
            <Text id={`${id}-value`} label={t('facts.value')} hint={t('facts.valueHint')} value={values.value} max={2000} onChange={(value) => set('value', value)} />
          </>}
          {mode === 'update' && (field
            ? <Labelled id={`${id}-value`} label={t('facts.newValue')} help={t('facts.updateField', { field: fieldLabel(collection, field) })}><FieldInput id={`${id}-value`} collection={collection} field={field} required value={values.value ?? null} onChange={(value) => set('value', value)} /></Labelled>
            : <Text id={`${id}-value`} label={t('facts.newValue')} hint={fact?.value ?? ''} value={values.value} max={2000} onChange={(value) => set('value', value)} />)}
          {mode !== 'end' && mode !== 'remove' && <Text id={`${id}-from`} label={t('facts.from')} hint={t('facts.dateHint')} help={t('facts.dateHelp')} value={values.from} max={10} onChange={(value) => set('from', value)} />}
          {(mode === 'end' || (mode === 'dates' && fact && fact.state !== 'current')) && <Text id={`${id}-until`} label={t('facts.until')} hint={t('facts.dateHint')}
            help={[mode === 'end' && field && t('facts.endField', { field: fieldLabel(collection, field) }), t('facts.dateHelp')].filter(Boolean).join(' ')}
            value={values.until} max={10} onChange={(value) => set('until', value)} />}
          {mode === 'add' && <Text id={`${id}-quote`} label={t('facts.quote')} hint={t('facts.quoteHint')} value={values.quote} max={1000} onChange={(value) => set('quote', value)} />}
        </>}
      </FactForm>
    );
  };
  const row = (fact: Fact) => {
    const field = fieldOf(fact);
    const others = current.filter((item) => fact.disagrees.includes(item.id));
    // One question per pair, under the first of the two.
    const asks = others.filter((item) => current.indexOf(item) > current.indexOf(fact));
    const offered = data.suggestions.filter((item) => item.factId === fact.id);
    const name = nameOf(fact);
    const value = field ? <FieldValue collection={collection} field={field} value={field.type === 'number' ? Number(fact.value) : fact.value} /> : fact.value;
    return (
      <li key={fact.id} className="space-y-2 py-3 text-sm [overflow-wrap:anywhere]">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-muted-foreground">{name}</span><span className="font-medium">{value}</span>
              {fact.due && <Badge variant="outline">{t('facts.due')}</Badge>}
              {fact.state === 'refused' ? <Badge variant="outline">{t('facts.refused')}</Badge> : fact.standing === 'ahead' && <Badge variant="outline">{t('facts.ahead')}</Badge>}</div>
            <FactMeta fact={fact} />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label={t('facts.more', { name: `${name}: ${fact.value}` })}><MoreHorizontal /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => open('dates', fact)}>{t(fact.state === 'refused' ? 'facts.wasTrue' : 'facts.dates')}</DropdownMenuItem>
              {fact.state !== 'current' && !fact.field && <DropdownMenuItem onSelect={() => act(fact, { action: 'reopen' }, t('facts.saved'))}>{t(fact.state === 'refused' ? 'facts.unrefuse' : 'facts.reopen')}</DropdownMenuItem>}
              <DropdownMenuItem variant="destructive" onSelect={() => open('remove', fact)}>{t('facts.remove')}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {values.fact === fact.id ? form(fact) : fact.state === 'current' && (
          <div className="flex flex-wrap gap-2">
            {!offered.length && fact.standing !== 'ahead' && <Button size="sm" variant="outline" disabled={quick.isPending} onClick={() => check(fact)}><Check aria-hidden="true" />{t('facts.check')}</Button>}
            <Button size="sm" variant="outline" onClick={() => open('update', fact)}>{t('facts.update')}</Button>
            {!offered.length && <Button size="sm" variant="ghost" onClick={() => open('end', fact)}>{t('facts.end')}</Button>}
          </div>
        )}
        {/* While a suggestion waits it asks the question, so only Update stays beside it. */}
        {offered.map((item) => (
          <SuggestionCard key={item.id} item={item} disabled={quick.isPending} onAnswer={(given) => given === 'decline' ? dismiss(item, fact) : answer(item, fact, given)}
            value={field ? valueText(collection, field, field.type === 'number' ? Number(item.value) : item.value) : item.value}
            help={field && item.says !== 'same' ? t(item.says === 'ended' ? 'facts.endField' : 'facts.updateField', { field: name }) : undefined} />
        ))}
        {asks.map((other) => (
          <div key={other.id} role="group" aria-label={t('facts.disagree')} className="space-y-2 rounded-lg border border-dynamic-yellow/50 bg-dynamic-yellow/5 p-3">
            <p className="font-medium">{t('facts.disagree')}</p>
            <div className="grid gap-3 sm:grid-cols-2">{[fact, other].map((item) => <div key={item.id} className="space-y-1"><p>{item.value}</p><FactMeta fact={item} /></div>)}</div>
            <div className="flex flex-wrap gap-2">
              {([[fact, other], [other, fact]] as const).map(([kept, over]) => <Button key={kept.id} size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal" disabled={quick.isPending}
                onClick={() => act(kept, { action: 'keep', over: over.id }, t('facts.saved'))}>{t('facts.keep', { value: short(kept.value) })}</Button>)}
              <Button size="sm" variant="ghost" disabled={quick.isPending} onClick={() => act(fact, { action: 'beside', other: other.id }, t('facts.saved'))}>{t('facts.both')}</Button>
            </div>
            <p className="text-muted-foreground text-xs">{[(fact.field ?? other.field) && t('facts.keepField', { value: fact.field ? fact.value : other.value }), t('facts.later')].filter(Boolean).join(' ')}</p>
          </div>
        ))}
      </li>
    );
  };
  // Without any fact, one small button is enough.
  if (!facts.length && mode !== 'add') return (
    <Button size="sm" variant="outline" className="h-7 border-dashed text-muted-foreground" title={t('facts.none')} onClick={() => open('add')}><Plus aria-hidden="true" />{t('facts.add')}</Button>
  );
  return (
    <FactSection>
      {current.length > 0 && <ul ref={settles} className="divide-y">{current.map(row)}</ul>}
      {mode === 'add' ? form() : <Button size="sm" variant="outline" onClick={() => open('add')}><Plus aria-hidden="true" />{t('facts.add')}</Button>}
      {past.length > 0 && <Disclosure className="text-sm" open={past.some((fact) => fact.id === values.fact) || undefined}>
        <DisclosureTitle className="cursor-pointer py-1 text-muted-foreground">{t('facts.earlier', { n: past.length })}</DisclosureTitle>
        <ul className="divide-y">{past.filter((fact, index) => index < EARLIER + shown || fact.id === values.fact).map(row)}</ul>
        {past.length > EARLIER + shown && <Button size="sm" variant="ghost" onClick={() => setShown(shown + 50)}>{t('facts.showEarlier')}</Button>}</Disclosure>}
      {facts.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
          <span>{t('facts.checkAfter')}</span>
          <Select value={String(data.checkDays)} onValueChange={(value) => days.mutate(Number(value))}>
            <SelectTrigger className="h-8 w-32" aria-label={t('facts.checkAfter')}><SelectValue /></SelectTrigger>
            <SelectContent>{CHECK_DAYS.map((n) => <SelectItem key={n} value={String(n)}>{n ? t('facts.days', { n }) : t('facts.never')}</SelectItem>)}</SelectContent>
          </Select>
          <span>{t('facts.checkScope', { name: collectionName(collection) })}</span>
        </div>
      )}
    </FactSection>
  );
}

function FactSection({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  return <section aria-labelledby={id} data-record-part="facts" tabIndex={-1} className="space-y-3 outline-none"><h3 id={id} className="font-semibold text-sm">{t('facts.title')}</h3>{children}</section>;
}

/** Since when, learned when, from where and when it was last checked. */
function FactMeta({ fact }: { fact: Fact }) {
  const { t } = useI18n();
  const dates = useDates();
  const date = useFactDate();
  return (
    <div className="space-y-0.5 text-muted-foreground text-xs">
      <p>{[
        fact.state === 'refused' ? null : fact.state === 'past' && fact.standing === 'now' ? t('facts.stillUntil', { until: date(fact.trueUntil, true) }) : fact.state === 'past' && !fact.trueFrom && !fact.trueUntil ? t('facts.noDates') : fact.state === 'past' ? t('facts.period', { from: date(fact.trueFrom), until: date(fact.trueUntil) }) : fact.trueFrom ? t(fact.standing === 'ahead' ? 'facts.starts' : 'facts.since', { when: date(fact.trueFrom, true) }) : t('facts.sinceUnknown'),
        t('facts.learned', { when: dates.full(fact.learnedAt) }),
        fact.checkedAt !== null && t('facts.checked', { when: dates.full(fact.checkedAt) }),
      ].filter(Boolean).join(' · ')}</p>
      {fact.sources.slice(-3).map((source, index) => <Source key={index} source={source} model={fact.model} />)}
    </div>
  );
}

function Source({ source, model }: { source: FactSource | null | undefined; model: string | null }) {
  const { t } = useI18n();
  if (!source) return null;
  return <>
    <p>{t('facts.source', { name: source.title || (source.kind === 'model' && model) || t(`facts.from.${source.kind}`) })}</p>
    {source.quote && <blockquote className="border-l-2 pl-2 italic">{source.quote}</blockquote>}
  </>;
}

const short = (value: string) => value.length > 40 ? `${value.slice(0, 40)}…` : value;

/** What a new text says about a fact, with the sentence it says it in. Nothing changes before an answer. */
function SuggestionCard({ item, value, help, disabled, onAnswer }: {
  item: FactSuggestion; value: string; help?: string; disabled: boolean; onAnswer: (given: 'accept' | 'both' | 'decline') => void;
}) {
  const { t } = useI18n();
  const date = useFactDate();
  const title = t(`facts.new.${item.says}`, { value });
  return (
    <div role="group" aria-label={title} className="space-y-2 rounded-lg border border-dynamic-blue/50 bg-dynamic-blue/5 p-3">
      <p className="font-medium">{title}</p>
      <div className="space-y-0.5 text-muted-foreground text-xs">
        <Source source={item.source} model={item.model} />
        <p>{[item.date && t(item.says === 'ended' ? 'facts.new.until' : 'facts.new.since', { when: date(item.date, true) }), item.model && t('facts.new.by', { model: item.model })].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal" disabled={disabled} onClick={() => onAnswer('accept')}>
          {t(item.says === 'same' ? 'facts.check' : item.says === 'ended' ? 'facts.end' : 'facts.new.accept', { value: short(value) })}</Button>
        {item.says === 'changed' && <Button size="sm" variant="outline" disabled={disabled} onClick={() => onAnswer('both')}>{t('facts.new.keepBoth')}</Button>}
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onAnswer('decline')}>{t('facts.new.dismiss')}</Button>
      </div>
      {help && <p className="text-muted-foreground text-xs">{help}</p>}
    </div>
  );
}

function FactForm({ children, error, busy, ready, submit, onSubmit, onCancel }: {
  children: (id: string) => ReactNode; error?: string; busy: boolean; ready: boolean; submit: string; onSubmit: () => void; onCancel: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <form noValidate className="space-y-3 rounded-lg border p-3" onSubmit={(event: FormEvent) => { event.preventDefault(); if (ready && !busy) onSubmit(); }}>
      {children(id)}
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{t('app.cancel')}</Button>
        <Button type="submit" size="sm" disabled={!ready || busy}>{submit}</Button>
      </div>
    </form>
  );
}

function Labelled({ id, label, help, children }: { id: string; label: string; help?: string; children: ReactNode }) {
  return <div className="space-y-1 text-sm"><label htmlFor={id} className="block">{label}</label>{children}{help && <p id={`${id}-help`} className="text-muted-foreground text-xs">{help}</p>}</div>;
}

function Text({ id, label, hint, help, value, max, onChange }: {
  id: string; label: string; hint: string; help?: string; value: RecordValue | undefined; max: number; onChange: (value: string) => void;
}) {
  return <Labelled id={id} label={label} help={help}><Input id={id} value={String(value ?? '')} placeholder={hint} maxLength={max} autoComplete="off" aria-describedby={help ? `${id}-help` : undefined} onChange={(event) => onChange(event.target.value)} /></Labelled>;
}
