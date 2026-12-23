import { useQuery } from '@tanstack/react-query';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { Candidate, Organization, Reason } from '../../profile/types';
import { useI18n } from '../i18n';
import { foundQuery, type OrganizationActions } from '../routes/profile/organization-api';
import { Loading } from './loading';
import { Panel } from './panel';
import { RecordLink } from './record-link';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Names from the person's records that may be organizations of theirs. Nothing is added or joined before they say so. */
export function OrganizationFind({ organizations, actions }: { organizations: Organization[]; actions: OrganizationActions }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery(foundQuery);
  const [past, setPast] = useState(false);
  const answered = data?.answered ?? [];
  return (
    <Panel title={t('find.org.title')} hint={t('find.org.hint')}>
      {error ? <p role="alert" className="text-sm">{errorMessage(error)}</p> : !data ? <Loading />
        : data.candidates.length ? <ul className="divide-y">{data.candidates.map((item) => <Asked key={item.name} item={item} organizations={organizations} actions={actions} />)}</ul>
          : <p className="text-muted-foreground text-sm">{t('find.org.none')}</p>}
      {answered.length > 0 && <div className="space-y-2">
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-expanded={past} onClick={() => setPast(!past)}>{t('find.answered', { n: answered.length })}</Button>
        {past && <ul className="space-y-1 text-sm">{answered.map(({ name, answer }) => (
          <li key={name} className="flex min-w-0 items-center gap-2"><span className="min-w-0 truncate" title={name}>{name}</span><Badge variant="secondary" className="shrink-0">{t(`find.said.${answer}`)}</Badge>
            <Button type="button" size="sm" variant="ghost" className="ml-auto h-7 shrink-0 px-2 text-xs" disabled={actions.busy} aria-label={`${t('find.askAgain')}: ${name}`} onClick={() => actions.answer.mutate({ name, answer: 'ask' })}>{t('find.askAgain')}</Button></li>
        ))}</ul>}
      </div>}
    </Panel>
  );
}

function Asked({ item: { name, spellings, reasons, like }, organizations, actions }: { item: Candidate; organizations: Organization[]; actions: OrganizationActions }) {
  const { t } = useI18n();
  const say = (answer: 'yes' | 'no' | 'partner') => actions.answer.mutate({ name, answer });
  const likely = organizations.filter(({ id }) => like.includes(id));
  const records = [...new Map(reasons.flatMap(({ sources }) => sources).map((source) => [source.key, source])).values()].slice(0, 3);
  const button = { type: 'button', size: 'sm', className: 'h-8 min-w-0 px-2.5 text-xs', disabled: actions.busy } as const;
  const same = organizations.length > 0 && <Select value="" disabled={actions.busy} onValueChange={(id) => { if (id) actions.answer.mutate({ name, answer: 'same', id }); }}>
    <SelectTrigger className="h-8 max-w-full text-xs" aria-label={`${t('find.same')}: ${name}`}><SelectValue placeholder={t('find.same')} /></SelectTrigger>
    <SelectContent>{[...likely, ...organizations.filter((other) => !likely.includes(other))].map((other) => <SelectItem key={other.id} value={other.id}>{other.name}</SelectItem>)}</SelectContent>
  </Select>;
  return (
    <li className="min-w-0 space-y-1.5 py-2.5 first:pt-0 last:pb-0">
      <h3 className="font-medium text-sm [overflow-wrap:anywhere]">{name}{spellings.length > 0 && <span className="font-normal text-muted-foreground"> ({spellings.slice(0, 3).join(', ')})</span>}</h3>
      <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]">{reasons.map((reason) => t(`find.why.${reason.kind}`, { n: reason.n, text: reasonText(reason) })).join(' ')}</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{records.map(({ key, record }) => record && <li key={key} className="flex min-w-0 max-w-full"><RecordLink record={record} /></li>)}</ul>
      {likely.length > 0 && <p className="text-xs">{t('find.like', { names: likely.map((other) => other.name).join(', ') })}</p>}
      <div className="flex flex-wrap gap-1.5">
        {likely.length > 0 && same}
        <div className="flex min-w-0 max-w-full gap-1.5">
          <Button {...button} variant={likely.length ? 'outline' : 'default'} aria-label={`${t('find.yes')}: ${name}`} onClick={() => say('yes')}>{t('find.yes')}</Button>
          <Button {...button} variant="outline" aria-label={`${t('find.partner')}: ${name}`} onClick={() => say('partner')}><span className="truncate">{t('find.partner')}</span></Button>
          <Button {...button} variant="ghost" aria-label={`${t('find.no')}: ${name}`} onClick={() => say('no')}>{t('find.no')}</Button>
        </div>
        {!likely.length && same}
      </div>
    </li>
  );
}
const reasonText = ({ text }: Reason) => text ?? '';
