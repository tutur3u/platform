import { useQuery } from '@tanstack/react-query';
import { Building2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import { type Candidate, type Organization, type Reason, type Relationship, RELATIONSHIPS } from '../../profile/types';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { foundQuery, type OrganizationActions, organizationsQuery, useOrganizations } from '../routes/profile/organization-api';
import { Loading } from './loading';
import { DoneLine } from './organization-links';
import { Panel } from './panel';
import { RecordLink } from './record-link';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Names from the person's records that may be organizations of theirs, on their profile. */
export function OrganizationFind({ organizations, actions }: { organizations: Organization[]; actions: OrganizationActions }) {
  const { t } = useI18n();
  return <Panel title={t('find.org.title')} hint={t('find.org.hint')}><FoundList organizations={organizations} actions={actions} /></Panel>;
}

/** How many names were found, where the organizations themselves are looked at. Nothing is shown when there are none. */
export function FoundNames({ onOpen, className }: { onOpen: () => void; className?: string }) {
  const { t } = useI18n();
  const n = useQuery(foundQuery).data?.candidates.length ?? 0;
  return n > 0 && <Button type="button" size="sm" variant="outline" className={className} title={t('find.org.title')} onClick={onOpen}><Building2 aria-hidden="true" />{t(counted('find.count', n), { n })}</Button>;
}

/** The same list in a window, for other pages. */
export function FoundWindow({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto overflow-x-hidden sm:max-w-xl">
        <DialogHeader><DialogTitle>{t('find.org.title')}</DialogTitle><DialogDescription>{t('find.org.hint')}</DialogDescription></DialogHeader>
        <Listed />
      </DialogContent>
    </Dialog>
  );
}
function Listed() {
  const { data } = useQuery(organizationsQuery);
  const actions = useOrganizations(() => { /* The list stays open for the next name. */ });
  return data ? <FoundList organizations={data.organizations} actions={actions} /> : <Loading />;
}

/** Nothing is added or joined before the person says so, for one name or for several at once. */
function FoundList({ organizations, actions }: { organizations: Organization[]; actions: OrganizationActions }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(foundQuery);
  const [past, setPast] = useState(false);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const last = actions.answer.isSuccess && actions.answer.variables.answer === 'same' ? { name: actions.answer.variables.name, to: actions.answer.data.organization } : undefined;
  const answered = data?.answered ?? [];
  const candidates = data?.candidates ?? [];
  // A name that was answered on its own is not chosen any more.
  const chosen = candidates.flatMap(({ name }) => marked.has(name) ? [name] : []);
  const mark = (name: string, on: boolean) => setMarked((before) => { const next = new Set(before); if (on) next.add(name); else next.delete(name); return next; });
  const all = chosen.length === candidates.length;
  return (
    <div className="space-y-3">
      {last?.to && <DoneLine busy={actions.busy} onUndo={() => actions.answer.mutate({ name: last.name, answer: 'apart', id: last.to!.id })}>{t('find.joined', { name: last.name, to: last.to.name })}</DoneLine>}
      {error ? <p role="alert" className="text-sm">{errorMessage(error)}</p> : !data ? <Loading />
        : candidates.length ? <>
          {candidates.length > 1 && <div role="group" aria-label={t('find.several')} className="flex flex-wrap items-center gap-1.5 rounded-lg bg-muted/50 p-2">
            <label className="flex min-h-8 items-center gap-2 px-1 text-sm"><Checkbox checked={all ? true : chosen.length ? 'indeterminate' : false} onCheckedChange={() => setMarked(all ? new Set() : new Set(candidates.map(({ name }) => name)))} />{chosen.length ? t('find.chosen', { n: chosen.length }) : t('find.chooseAll')}</label>
            {chosen.length > 0 && <Answers busy={actions.busy} onAnswer={(answer, relationship) => actions.answerAll.mutate({ names: chosen, answer, ...(relationship && { relationship }) }, { onSuccess: () => setMarked(new Set()) })} />}
          </div>}
          <ul className="divide-y">{candidates.map((item) => <Asked key={item.name} item={item} organizations={organizations} actions={actions} marked={candidates.length > 1 ? marked.has(item.name) : undefined} onMark={(on) => mark(item.name, on)} />)}</ul>
        </> : <p className="text-muted-foreground text-sm">{t('find.org.none')}</p>}
      {answered.length > 0 && <div className="space-y-2">
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-expanded={past} onClick={() => setPast(!past)}>{t('find.answered', { n: answered.length })}</Button>
        {past && <ul className="space-y-1 text-sm">{answered.map(({ name, answer }) => (
          <li key={name} className="flex min-w-0 items-center gap-2"><span className="min-w-0 truncate" title={name}>{name}</span><Badge variant="secondary" className="shrink-0">{t(`find.said.${answer}`)}</Badge>
            <Button type="button" size="sm" variant="ghost" className="ml-auto h-7 shrink-0 px-2 text-xs" disabled={actions.busy} aria-label={`${t('find.askAgain')}: ${name}`} onClick={() => actions.answer.mutate({ name, answer: 'ask' })}>{t('find.askAgain')}</Button></li>
        ))}</ul>}
      </div>}
    </div>
  );
}

/** Yes, a client or partner, or no: for one name, or for all that are chosen. */
function Answers({ name, busy, quiet, onAnswer }: { name?: string; busy: boolean; quiet?: boolean; onAnswer: (answer: 'yes' | 'no', relationship?: Relationship) => void }) {
  const { t } = useI18n();
  const said = (text: string) => name ? `${text}: ${name}` : text;
  const button = { type: 'button', size: 'sm', className: 'h-8 shrink-0 px-2.5 text-xs', disabled: busy } as const;
  return (
    <div className="flex min-w-0 max-w-full gap-1.5">
      <Button {...button} variant={quiet ? 'outline' : 'default'} aria-label={said(t('find.yes'))} onClick={() => onAnswer('yes')}>{t('find.yes')}</Button>
      <Select value="" disabled={busy} onValueChange={(value) => { if (value) onAnswer('yes', value as Relationship); }}>
        <SelectTrigger className="h-8 w-auto min-w-0 text-xs" aria-label={said(t('find.partner'))}><SelectValue placeholder={t('find.partner')} /></SelectTrigger>
        <SelectContent>{RELATIONSHIPS.filter((item) => item !== 'member').map((item) => <SelectItem key={item} value={item}>{t(`org.relationship.${item}`)}</SelectItem>)}</SelectContent>
      </Select>
      <Button {...button} variant="ghost" aria-label={said(t('find.no'))} onClick={() => onAnswer('no')}>{t('find.no')}</Button>
    </div>
  );
}

function Asked({ item: { name, spellings, reasons, like, partner }, organizations, actions, marked, onMark }: { item: Candidate; organizations: Organization[]; actions: OrganizationActions; marked?: boolean; onMark: (on: boolean) => void }) {
  const { t } = useI18n();
  const likely = organizations.filter(({ id }) => like.includes(id));
  const records = [...new Map(reasons.flatMap(({ sources }) => sources).map((source) => [source.key, source])).values()].slice(0, 3);
  const same = organizations.length > 0 && <Select value="" disabled={actions.busy} onValueChange={(id) => { if (id) actions.answer.mutate({ name, answer: 'same', id }); }}>
    <SelectTrigger className="h-8 w-auto max-w-full text-xs" aria-label={`${t('find.same')}: ${name}`}><SelectValue placeholder={t('find.same')} /></SelectTrigger>
    <SelectContent>{[...likely, ...organizations.filter((other) => !likely.includes(other))].map((other) => <SelectItem key={other.id} value={other.id}>{other.name}</SelectItem>)}</SelectContent>
  </Select>;
  return (
    <li className="flex min-w-0 gap-2.5 py-2.5 first:pt-0 last:pb-0">
      {marked !== undefined && <Checkbox className="mt-0.5 shrink-0" checked={marked} aria-label={t('ex.selectNamed', { name })} onCheckedChange={(on) => onMark(on === true)} />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="font-medium text-sm [overflow-wrap:anywhere]">{name}{spellings.length > 0 && <span className="font-normal text-muted-foreground"> ({spellings.slice(0, 3).join(', ')})</span>}</h3>
        <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{reasons.map((reason) => t(`find.why.${reason.kind}`, { n: reason.n, text: reasonText(reason) })).join(' ')}</p>
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{records.map(({ key, record }) => record && <li key={key} className="flex min-w-0 max-w-full"><RecordLink record={record} /></li>)}</ul>
        {partner && <p className="text-xs">{t('find.saidPartner')}</p>}
        {likely.length > 0 && <p className="text-xs">{t('find.like', { names: likely.map((other) => other.name).join(', ') })}</p>}
        <div className="flex flex-wrap gap-1.5">
          {likely.length > 0 && same}
          <Answers name={name} busy={actions.busy} quiet={likely.length > 0 || marked !== undefined} onAnswer={(answer, relationship) => actions.answer.mutate(answer === 'no' ? { name, answer } : { name, answer, ...(relationship && { relationship }) })} />
          {!likely.length && same}
        </div>
      </div>
    </li>
  );
}
const reasonText = ({ text }: Reason) => text ?? '';
