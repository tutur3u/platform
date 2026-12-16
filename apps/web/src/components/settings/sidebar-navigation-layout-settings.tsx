'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useUserBooleanConfig } from '@/hooks/use-user-config';
import { SIDEBAR_RECENT_NAVIGATION_ENABLED_CONFIG_ID } from '../../app/[locale]/(dashboard)/[wsId]/sidebar-navigation-preferences';

export function SidebarRecentNavigationSetting() {
  const t = useTranslations('settings.preferences.sidebar_layout');
  const {
    value: recentNavigationEnabled,
    setValue: setRecentNavigationEnabled,
    isLoading: isRecentNavigationLoading,
  } = useUserBooleanConfig(SIDEBAR_RECENT_NAVIGATION_ENABLED_CONFIG_ID, false);

  return (
    <SettingItemTab
      title={t('recent_title')}
      description={t('recent_description')}
    >
      <Switch
        checked={recentNavigationEnabled}
        onCheckedChange={setRecentNavigationEnabled}
        disabled={isRecentNavigationLoading}
      />
    </SettingItemTab>
  );
}
