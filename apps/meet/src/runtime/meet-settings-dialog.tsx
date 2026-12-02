'use client';

import type { MeetSettingsDraft } from '@tuturuuu/meet-core/features/workspace-settings/workspace-meet-settings-page';
import { Paintbrush, PanelLeft, Sparkles, Video } from '@tuturuuu/icons';
import {
  createAccountSettingsNavGroup,
  SatelliteAccountSettingsPanel,
} from '@tuturuuu/satellite/account-settings';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { AppearanceSettings } from '@tuturuuu/ui/custom/settings/appearance-settings';
import {
  SettingsDialogShell,
  type SettingsNavGroup,
} from '@tuturuuu/ui/custom/settings-dialog-shell';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { useTranslations } from 'next-intl';
import { lazy, useState } from 'react';
import { MEET_DEFAULTS_SETTINGS_TAB } from './meet-settings-tab';
import { MiraSettings } from './mira-settings';
import { MeetSidebarSettings } from './sidebar-settings';

const WorkspaceMeetSettingsPanel = lazy(() =>
  import('@tuturuuu/meet-core/features/workspace-settings/workspace-meet-settings-page').then(
    (module) => ({ default: module.WorkspaceMeetSettingsPanel })
  )
);

export interface MeetSettingsDialogProps {
  accountId: string;
  canManageMeetSettings: boolean;
  canManageVersionBadge?: boolean;
  centralUrl: string;
  defaultTab?: string;
  user: WorkspaceUser | null;
  wsId: string;
}

/**
 * Meet's canonical settings dialog. Workspace settings managers see Meet's
 * workspace meeting defaults alongside the shared account tabs (including
 * account-level Mira consent), appearance, sidebar preferences, and the
 * onboarding guide.
 */
export function MeetSettingsDialog({
  accountId,
  canManageMeetSettings,
  canManageVersionBadge,
  centralUrl,
  defaultTab,
  user,
  wsId,
}: MeetSettingsDialogProps) {
  const t = useTranslations();
  const showMeetDefaults = Boolean(canManageMeetSettings && wsId);
  const fallbackTab = showMeetDefaults ? MEET_DEFAULTS_SETTINGS_TAB : 'profile';
  const initialTab =
    defaultTab &&
    (defaultTab !== MEET_DEFAULTS_SETTINGS_TAB || showMeetDefaults)
      ? defaultTab
      : fallbackTab;
  const [activeTab, setActiveTab] = useState(initialTab);
  const [drafts, setDrafts] = useState<
    Record<string, MeetSettingsDraft | null>
  >({});

  const account = createAccountSettingsNavGroup(t);
  const navItems: SettingsNavGroup[] = [
    ...(showMeetDefaults
      ? [
          {
            label: t('command_launcher.app_names.meet'),
            items: [
              {
                description: t('meet.workspace_settings.description'),
                icon: Video,
                keywords: [
                  t('meet.workspace_settings.title'),
                  t('meet.workspace_settings.sections.joining'),
                  t('meet.workspace_settings.sections.media'),
                  t('meet.workspace_settings.sections.activities'),
                  t('meet.workspace_settings.sections.records'),
                  'Meeting defaults',
                  'Lobby',
                  'Guests',
                  'Mira',
                  'Recording',
                ],
                label: t('meet.workspace_settings.title'),
                name: MEET_DEFAULTS_SETTINGS_TAB,
              },
            ],
          },
        ]
      : []),
    {
      ...account,
      items: [
        ...account.items,
        {
          // The switch row names the setting and its scope; the breadcrumb
          // names the page.
          hideContentHeader: true,
          icon: Sparkles,
          keywords: [t('meet.mira_consent.allow_in_meetings')],
          label: t('meet.mira_adults.settings_tab'),
          name: 'mira',
        },
      ],
    },
    {
      label: t('satellite-account-settings.preferences'),
      items: [
        {
          description: t('satellite-account-settings.appearance_description'),
          icon: Paintbrush,
          keywords: ['Appearance', 'Theme', 'Language'],
          label: t('satellite-account-settings.appearance'),
          name: 'appearance',
        },
        {
          description: t('settings.preferences.sidebar_description'),
          icon: PanelLeft,
          keywords: ['Sidebar', 'Navigation', 'Menu'],
          label: t('settings.preferences.sidebar'),
          name: 'sidebar',
        },
      ],
    },
  ];

  return (
    <SettingsDialogShell
      activeTab={activeTab}
      keyboardNavigation
      navItems={navItems}
      onActiveTabChange={setActiveTab}
    >
      {activeTab === MEET_DEFAULTS_SETTINGS_TAB && showMeetDefaults && (
        <WorkspaceMeetSettingsPanel
          key={wsId}
          wsId={wsId}
          draft={drafts[wsId] ?? null}
          onDraftChange={(draft) =>
            setDrafts((current) => ({ ...current, [wsId]: draft }))
          }
        />
      )}
      <SatelliteAccountSettingsPanel
        activeTab={activeTab}
        centralUrl={centralUrl}
        user={user}
      />
      {activeTab === 'mira' && <MiraSettings accountId={accountId} />}
      {activeTab === 'appearance' && (
        <AppearanceSettings
          canManageVersionBadge={
            canManageVersionBadge ?? isExactTuturuuuDotComEmail(user?.email)
          }
        />
      )}
      {activeTab === 'sidebar' && <MeetSidebarSettings />}
    </SettingsDialogShell>
  );
}
