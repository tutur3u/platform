import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ExternalLink, Plus, Star } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useState } from 'react';
import { type Organization, type OrganizationList, ORGANIZATIONS } from '../../../profile/types';
import { Loading } from '../../components/loading';
import { OrganizationFind } from '../../components/organization-find';
import { Panel } from '../../components/panel';
import { ProfileConnected } from '../../components/profile-connected';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { initialsOf, readNames } from '../../lib/linked-names';
import { OrganizationForm } from './form';
import { type OrganizationActions, organizationsQuery, useOrganizations } from './organization-api';

/** Every organization of the person as a card, one of them open, and what is used in this project. */
export function OrganizationsView({ children }: { children: ReactNode }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery({ ...organizationsQuery, refetchOnWindowFocus: 'always' });
  const [picked, setPicked] = useState<string | null>();
  const actions = useOrganizations(setPicked);
  if (error) return <p role="alert">{errorMessage(error)}</p>;
  if (!data) return <Loading />;
  const { organizations, primary, current } = data;
  const first = organizations.find(({ id }) => id === current) ?? organizations.find(({ id }) => id === primary) ?? organizations[0];
  // One that was deleted elsewhere makes room for the first. Closing all of them is a choice too.
  const open = picked === null ? undefined : organizations.find(({ id }) => id === picked) ?? first;
  return (
    <div className="space-y-4">
      {organizations.length ? <ul className="space-y-3">{organizations.map((item) => (
        <li key={item.id}><OrganizationCard organization={item} open={item === open} primary={item.id === primary} actions={actions} onOpen={(on) => setPicked(on ? item.id : null)} /></li>
      ))}</ul> : <Panel title={t('org.empty')}><p className="text-muted-foreground text-sm">{t('org.emptyHint')}</p></Panel>}
      <AddOrganization actions={actions} first={!organizations.length} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {(organizations.length > 0 || data.gone) && <InProject list={data} actions={actions} />}
          <OrganizationFind organizations={organizations} actions={actions} />
        </div>
        <div className="space-y-4">
          {open && <ProfileConnected key={open.id} organization={open} />}
          {children}
        </div>
      </div>
    </div>
  );
}

/** One organization: who it is and what the person does there at a glance, and its fields once it is open. */
function OrganizationCard({ organization, open, primary, actions, onOpen }: { organization: Organization; open: boolean; primary: boolean; actions: OrganizationActions; onOpen: (open: boolean) => void }) {
  const { t } = useI18n();
  const id = useId();
  const { name, data: said } = organization;
  const title = name || t('records.untitled');
  const role = readNames(String(said.my_role ?? '')).text;
  const star = t(primary ? 'org.primary' : 'org.makePrimary');
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border bg-card">
      <header className="flex items-center gap-1 p-3 sm:px-5">
        <h3 className="min-w-0 flex-1">
          <button type="button" aria-expanded={open} aria-controls={`${id}-fields`} className="flex w-full min-w-0 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2" onClick={() => onOpen(!open)}>
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted font-semibold text-muted-foreground text-sm">{initialsOf(title)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2"><span id={id} title={title} className="truncate font-semibold text-base">{title}</span>
                {(said.status === 'planned' || said.status === 'inactive') && <Badge variant="secondary" className="shrink-0">{t(`org.status.${said.status}`)}</Badge>}</span>
              {role && <span className="block truncate font-normal text-muted-foreground text-sm" title={role}>{role}</span>}
            </span>
            <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground motion-safe:transition-transform', open && 'rotate-180')} />
          </button>
        </h3>
        <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-pressed={primary} aria-label={`${star}: ${title}`} title={star} disabled={actions.busy} onClick={() => actions.choose.mutate({ primary: primary ? null : organization.id })}><Star aria-hidden="true" className={primary ? 'fill-current' : undefined} /></Button>
        <Button asChild size="icon" variant="ghost" className="size-8 shrink-0"><Link to="/c/$collectionId" params={{ collectionId: ORGANIZATIONS }} search={{ record: organization.id }} aria-label={`${t('org.record')}: ${title}`} title={t('org.record')}><ExternalLink aria-hidden="true" /></Link></Button>
      </header>
      <div id={`${id}-fields`} hidden={!open} className="border-t p-4 sm:p-5">{open && <OrganizationForm organization={organization} />}</div>
    </section>
  );
}

function AddOrganization({ actions, first }: { actions: OrganizationActions; first: boolean }) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" size="sm" variant={first ? 'default' : 'ghost'}><Plus aria-hidden="true" />{t('org.add')}</Button></PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1rem)]">
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (name.trim() && !actions.busy) actions.add.mutate(name.trim(), { onSuccess: () => { setName(''); setOpen(false); } }); }}>
          <label htmlFor={id} className="font-medium text-sm">{t('profile2.name')}</label>
          <div className="flex gap-2"><Input id={id} autoFocus autoComplete="off" maxLength={200} value={name} placeholder={t('hint.organization.name')} onChange={(event) => setName(event.target.value)} />
            <Button type="submit" disabled={!name.trim() || actions.busy}>{t('org.addShort')}</Button></div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

/** Which organization's facts Chat and suggestions get in this project. */
function InProject({ list: { organizations, primary, project, gone }, actions }: { list: OrganizationList; actions: OrganizationActions }) {
  const { t } = useI18n();
  const main = organizations.find(({ id }) => id === primary)?.name;
  return (
    <Panel title={t('org.project')} hint={t('org.projectHint')}>
      <Select value={project} disabled={actions.busy} onValueChange={(value) => actions.choose.mutate({ project: value })}>
        <SelectTrigger className="w-full" aria-label={t('org.project')}><SelectValue placeholder={t('input.choice')} /></SelectTrigger>
        <SelectContent>
          <SelectItem value="primary">{main ? t('org.projectPrimary', { name: main }) : t('org.primary')}</SelectItem>
          {organizations.map(({ id, name }) => <SelectItem key={id} value={id}>{name || t('records.untitled')}</SelectItem>)}
          <SelectItem value="none">{t('org.projectNone')}</SelectItem>
        </SelectContent>
      </Select>
      {gone && <p role="status" className="text-sm">{t('org.projectGone')}</p>}
    </Panel>
  );
}
