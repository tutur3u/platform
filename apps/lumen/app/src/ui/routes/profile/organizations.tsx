import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronDown, ExternalLink, Plus, Star } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useId, useState } from 'react';
import { isOwn, type Organization, type OrganizationList, ORGANIZATIONS, type Relationship } from '../../../profile/types';
import { inTree, partsOf } from '../../../profile/tree';
import { Loading } from '../../components/loading';
import { OrganizationFind } from '../../components/organization-find';
import { OrganizationRelationship } from '../../components/organization-relationship';
import { Panel } from '../../components/panel';
import { ProfileConnected } from '../../components/profile-connected';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { initialsOf, readNames } from '../../lib/linked-names';
import { OrganizationForm } from './form';
import { type OrganizationActions, organizationsQuery, useOrganizations } from './organization-api';

/** Every organization of the person as a card, with clients and partners below, one of them open, and what is used in this project. */
export function OrganizationsView({ children }: { children: ReactNode }) {
  const { t, errorMessage } = useI18n();
  const { data, error } = useQuery({ ...organizationsQuery, refetchOnWindowFocus: 'always' });
  const [picked, setPicked] = useState<string | null>();
  const heading = useId();
  const actions = useOrganizations(setPicked);
  if (error) return <p role="alert">{errorMessage(error)}</p>;
  if (!data) return <Loading />;
  const { organizations, primary, current } = data;
  const first = organizations.find(({ id }) => id === current) ?? organizations.find(({ id }) => id === primary) ?? organizations.find(isOwn) ?? organizations[0];
  // One that was deleted elsewhere makes room for the first. Closing all of them is a choice too.
  const open = picked === null ? undefined : organizations.find(({ id }) => id === picked) ?? first;
  const own = organizations.filter(isOwn);
  const others = organizations.filter((item) => !isOwn(item));
  const cards = (items: Organization[]) => items.length > 0 && <ul className="space-y-3">{inTree(items, ({ id }) => id, ({ parent }) => parent).map(({ item, depth }) => (
    <li key={item.id} className={INDENT[Math.min(depth, INDENT.length - 1)]}><OrganizationCard organization={item} all={organizations} open={item === open} primary={item.id === primary} actions={actions} onOpen={(on) => setPicked(on ? item.id : null)} /></li>
  ))}</ul>;
  return (
    <div className="space-y-4">
      {organizations.length ? cards(own) : <Panel title={t('org.empty')}><p className="text-muted-foreground text-sm">{t('org.emptyHint')}</p></Panel>}
      {others.length > 0 && <section aria-labelledby={heading} className="space-y-3">
        <h2 id={heading} className="font-medium text-sm">{t('org.others')}</h2>
        {cards(others)}
      </section>}
      <AddOrganization actions={actions} first={!organizations.length} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          {(own.length > 0 || data.gone) && <InProject list={{ ...data, organizations: own }} actions={actions} />}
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

/** How far the card of a part stands in from its whole. Deeper ones stand like the last. */
const INDENT = [undefined, 'ml-4 sm:ml-8', 'ml-8 sm:ml-16', 'ml-10 sm:ml-24'];

/** One organization: who it is and what the person does there at a glance, and its fields once it is open. */
function OrganizationCard({ organization, all, open, primary, actions, onOpen }: { organization: Organization; all: readonly Organization[]; open: boolean; primary: boolean; actions: OrganizationActions; onOpen: (open: boolean) => void }) {
  const { t } = useI18n();
  const id = useId();
  const { name, data: said, relationship } = organization;
  const title = name || t('records.untitled');
  const whole = all.find((item) => item.id === organization.parent);
  const about = [whole && t('org.partOf', { name: whole.name || t('records.untitled') }), readNames(String(said.my_role ?? '')).text].filter(Boolean).join(' · ');
  const inside = open ? partsOf(organization.id, all) : undefined;
  const star = t(primary ? 'org.primary' : 'org.makePrimary');
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border bg-card">
      <header className="flex items-center gap-1 p-3 sm:px-5">
        <h3 className="min-w-0 flex-1">
          <button type="button" aria-expanded={open} aria-controls={`${id}-fields`} className="flex w-full min-w-0 items-center gap-3 rounded-lg text-left" onClick={() => onOpen(!open)}>
            <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted font-semibold text-muted-foreground text-sm">{initialsOf(title)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2"><span id={id} title={title} className="truncate font-semibold text-base">{title}</span>
                {relationship !== 'member' && <Badge variant="outline" className="shrink-0">{t(`org.relationship.${relationship}`)}</Badge>}
                {(said.status === 'planned' || said.status === 'inactive') && <Badge variant="secondary" className="shrink-0">{t(`org.status.${said.status}`)}</Badge>}</span>
              {about && <span className="block truncate font-normal text-muted-foreground text-sm" title={about}>{about}</span>}
            </span>
            <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-muted-foreground motion-safe:transition-transform', open && 'rotate-180')} />
          </button>
        </h3>
        {isOwn(organization) && <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-pressed={primary} aria-label={`${star}: ${title}`} title={star} disabled={actions.busy} onClick={() => actions.choose.mutate({ primary: primary ? null : organization.id })}><Star aria-hidden="true" className={primary ? 'fill-current' : undefined} /></Button>}
        <Button asChild size="icon" variant="ghost" className="size-8 shrink-0"><Link to="/c/$collectionId" params={{ collectionId: ORGANIZATIONS }} search={{ record: organization.id }} aria-label={`${t('org.record')}: ${title}`} title={t('org.record')}><ExternalLink aria-hidden="true" /></Link></Button>
      </header>
      <div id={`${id}-fields`} hidden={!open} className="border-t p-4 sm:p-5">{open && <OrganizationForm organization={organization} wholes={all.filter((item) => item.id !== organization.id && !inside!.has(item.id))} />}</div>
    </section>
  );
}

function AddOrganization({ actions, first }: { actions: OrganizationActions; first: boolean }) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState<Relationship>('member');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" size="sm" variant={first ? 'default' : 'ghost'}><Plus aria-hidden="true" />{t('org.add')}</Button></PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1rem)]">
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (name.trim() && !actions.busy) actions.add.mutate({ name: name.trim(), ...(relationship !== 'member' && { relationship }) }, { onSuccess: () => { setName(''); setRelationship('member'); setOpen(false); } }); }}>
          <label htmlFor={id} className="font-medium text-sm">{t('profile2.name')}</label>
          <div className="flex gap-2"><Input id={id} autoFocus autoComplete="off" maxLength={200} value={name} placeholder={t('hint.organization.name')} onChange={(event) => setName(event.target.value)} />
            <Button type="submit" disabled={!name.trim() || actions.busy}>{t('org.addShort')}</Button></div>
          <label htmlFor={`${id}-relationship`} className="font-medium text-sm">{t('org.relationship')}</label>
          <OrganizationRelationship id={`${id}-relationship`} value={relationship} onChange={setRelationship} />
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
