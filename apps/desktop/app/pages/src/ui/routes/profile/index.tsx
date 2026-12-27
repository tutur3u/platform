import { useQuery } from '@tanstack/react-query';
import { Compass, MessageSquare, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { slides } from '../../lib/sliding-mark';
import { useState } from 'react';
import type { FillKind } from '../../../profile/types';
import { IdentityPanel } from '../../components/identity-panel';
import { Loading } from '../../components/loading';
import { Page, PageTitle } from '../../components/page';
import { Panel } from '../../components/panel';
import { ProfileConnected } from '../../components/profile-connected';
import { useI18n } from '../../i18n';
import { profileQuery } from '../../mind-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { MyProfileForm } from './form';
import { OrganizationsView } from './organizations';

export function ProfileView() {
  const { t, errorMessage } = useI18n();
  const [kind, setKind] = useState<FillKind>('me');
  // Another window can have changed it.
  const profile = useQuery({ ...profileQuery, refetchOnWindowFocus: 'always' });
  const settings = useSettingsNavigation();
  const effects = [[MessageSquare, 'profile2.effect1'], [Compass, 'profile2.effect2'], [Waypoints, 'profile2.effect3']] as const;
  const effect = (
    <Panel title={t('profile2.effect')}>
      <ul className="space-y-3 text-sm">{effects.map(([Icon, key]) => <li key={key} className="flex gap-3"><Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{t(key)}</li>)}</ul>
      <p className="text-muted-foreground text-xs">{t('profile2.private')}</p>
      <Button size="sm" variant="outline" className="self-start" onClick={() => settings.open('memory', 'chats')}>{t('memory.choose')}</Button>
    </Panel>
  );
  return (
    <Page className="space-y-5 pb-24 md:pb-24">
      <header className="space-y-2">
        <PageTitle>{t('profile2.title')}</PageTitle>
        <p className="max-w-2xl text-muted-foreground">{t('profile2.lead')}</p>
      </header>
      <Tabs value={kind} onValueChange={(value) => setKind(value as FillKind)}>
        <TabsList ref={slides}><TabsTrigger value="me">{t('profile2.me')}</TabsTrigger><TabsTrigger value="organization">{t('org.tab')}</TabsTrigger></TabsList>
      </Tabs>
      {kind === 'organization' ? <OrganizationsView>{effect}</OrganizationsView> : <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {profile.error ? <p role="alert">{errorMessage(profile.error)}</p> : !profile.data ? <Loading /> : <MyProfileForm data={profile.data.me} />}
        <div className="space-y-4">
          <IdentityPanel /><ProfileConnected />
          {profile.data && <Panel title={t('profile2.complete', { n: profile.data.complete })}>
            <div aria-hidden="true" className="h-2 overflow-hidden rounded-full" style={{ background: 'color-mix(in oklab, var(--chart-1) 16%, transparent)' }}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${profile.data.complete}%`, background: 'var(--chart-1)' }} />
            </div>
          </Panel>}
          {effect}
        </div>
      </div>}
    </Page>
  );
}
