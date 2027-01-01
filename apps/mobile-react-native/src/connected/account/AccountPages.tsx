import React, { useState, useSyncExternalStore } from 'react';
import type { AccountSettingsController } from '../../state/account-settings-controller';
import type { AppearanceStore } from '../../state/appearance-store';
import { AccountScreen, type AccountScreenProps } from '../AccountScreen';
import { useReload } from '../shell/useReload';
import { ProfilePage } from './ProfilePage';
import { SettingsPage } from './SettingsPage';

/** The account, and the pages that open from it. */
export function AccountPages({
  settings,
  appearance,
  ...account
}: Omit<AccountScreenProps, 'profile' | 'onOpenProfile' | 'onOpenSettings'> & {
  readonly settings: AccountSettingsController;
  readonly appearance: AppearanceStore;
}) {
  const [page, setPage] = useState<'profile' | 'settings' | null>(null);
  const { profile, dates, saving } = useSyncExternalStore(
    settings.subscribe,
    settings.getSnapshot
  );
  useReload(settings.loadProfile, { onlyOnReturn: true });
  const { user, locale } = account;
  const close = () => setPage(null);

  if (page === 'profile') {
    return (
      <ProfilePage
        profile={profile}
        email={user.email}
        saving={saving}
        locale={locale}
        onSave={settings.saveNames}
        onRetry={() => void settings.loadProfile()}
        onClose={close}
      />
    );
  }
  if (page === 'settings') {
    return (
      <SettingsPage
        scopeKey={user.id}
        appearance={appearance}
        dates={dates}
        saving={saving}
        locale={locale}
        load={settings.loadDates}
        onSave={settings.saveDates}
        onClose={close}
      />
    );
  }
  return (
    <AccountScreen
      {...account}
      profile={profile.value}
      onOpenProfile={() => setPage('profile')}
      onOpenSettings={() => setPage('settings')}
    />
  );
}
