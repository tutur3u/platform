'use client';

import { SHOW_VERSION_BADGE_CONFIG_ID } from '@tuturuuu/internal-api/users';
import { useUserBooleanConfig } from '@tuturuuu/ui/hooks/use-user-config';
import { Switch } from '@tuturuuu/ui/switch';
import {
  TUTURUUU_PLATFORM_BUILD_METADATA,
  TUTURUUU_PLATFORM_VERSION,
} from '@tuturuuu/utils/platform-release';
import { useTranslations } from 'next-intl';
import { SettingItemTab } from './settings-item-tab';
import { VERSION_BADGE_HIDE_UNTIL_HOVER_CONFIG_ID } from './version-badge-config';

/**
 * The running version, read-only, for every signed-in user. Members who can
 * manage the badge also see the commit it was built from.
 */
export function VersionInfoSetting({ showCommit }: { showCommit: boolean }) {
  const t = useTranslations('version-badge');

  return (
    <SettingItemTab title={t('version')} layout="compact">
      <span className="font-mono text-muted-foreground text-sm">
        v{TUTURUUU_PLATFORM_VERSION}
        {showCommit
          ? ` · ${TUTURUUU_PLATFORM_BUILD_METADATA.shortCommitHash}`
          : null}
      </span>
    </SettingItemTab>
  );
}

export function VersionBadgeSetting({ canManage }: { canManage: boolean }) {
  if (!canManage) {
    return null;
  }

  return <VersionBadgeSettingControl />;
}

function VersionBadgeSettingControl() {
  const t = useTranslations('version-badge');
  const show = useUserBooleanConfig(SHOW_VERSION_BADGE_CONFIG_ID, false);
  // On by default in every app: the badge stays transparent until hovered.
  const hideUntilHover = useUserBooleanConfig(
    VERSION_BADGE_HIDE_UNTIL_HOVER_CONFIG_ID,
    true
  );

  return (
    <>
      <SettingItemTab
        title={t('setting_title')}
        description={t('setting_description')}
      >
        <Switch
          aria-label={t('setting_toggle_label')}
          checked={show.value}
          disabled={show.isLoading || show.isPending}
          onCheckedChange={show.setValue}
        />
      </SettingItemTab>
      {show.value ? (
        <SettingItemTab title={t('hide_until_hover_title')}>
          <Switch
            aria-label={t('hide_until_hover_title')}
            checked={hideUntilHover.value}
            disabled={hideUntilHover.isLoading || hideUntilHover.isPending}
            onCheckedChange={hideUntilHover.setValue}
          />
        </SettingItemTab>
      ) : null}
    </>
  );
}
