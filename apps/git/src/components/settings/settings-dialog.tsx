'use client';

import { Paintbrush, PanelLeft } from '@tuturuuu/icons';
import {
  createAccountSettingsNavGroup,
  SatelliteAccountSettingsPanel,
} from '@tuturuuu/satellite/account-settings';
import {
  createWorkspaceSettingsNavGroup,
  isWorkspaceSettingsTab,
  SatelliteWorkspaceSettingsPanel,
  SettingsWorkspaceBreadcrumb,
} from '@tuturuuu/satellite/workspace-settings';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { AppearanceSettings } from '@tuturuuu/ui/custom/settings/appearance-settings';
import SharedSidebarSettings from '@tuturuuu/ui/custom/settings/sidebar-settings';
import { SettingsDialogShell } from '@tuturuuu/ui/custom/settings-dialog-shell';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSidebar } from '@/context/sidebar-context';

export function SettingsDialog({
  centralUrl,
  defaultTab = 'profile',
  user,
  wsId,
}: {
  centralUrl: string;
  defaultTab?: string;
  user: WorkspaceUser | null;
  wsId?: string;
}) {
  const t = useTranslations();
  const [activeTab, setActiveTab] = useState(defaultTab);
  // Git's workspace routes serve only the root workspace; the personal guard
  // keeps the owner-only rule if that ever widens.
  const personal = wsId === 'personal';
  const showWorkspacePanel =
    Boolean(wsId) && isWorkspaceSettingsTab(activeTab, { personal });
  const navItems = [
    ...(wsId ? [createWorkspaceSettingsNavGroup(t, { personal })] : []),
    createAccountSettingsNavGroup(t),
    {
      items: [
        {
          description: t('settings-account.appearance-description'),
          icon: Paintbrush,
          keywords: ['Appearance', 'Theme'],
          label: t('settings.preferences.appearance'),
          name: 'appearance',
        },
        {
          description: t('settings.preferences.sidebar_description'),
          icon: PanelLeft,
          keywords: ['Sidebar', 'Navigation'],
          label: t('settings.preferences.sidebar'),
          name: 'sidebar',
        },
      ],
      label: t('settings.preferences.title'),
    },
  ];

  return (
    <SettingsDialogShell
      activeGroupBreadcrumb={
        wsId && showWorkspacePanel ? (
          <SettingsWorkspaceBreadcrumb
            activeTab={activeTab}
            appId="git"
            wsId={wsId}
          />
        ) : undefined
      }
      activeTab={activeTab}
      keyboardNavigation
      navItems={navItems}
      onActiveTabChange={setActiveTab}
    >
      {wsId && showWorkspacePanel && (
        <SatelliteWorkspaceSettingsPanel
          activeTab={activeTab}
          user={user}
          wsId={wsId}
        />
      )}
      <SatelliteAccountSettingsPanel
        activeTab={activeTab}
        centralUrl={centralUrl}
        user={user}
      />
      {activeTab === 'appearance' && (
        <AppearanceSettings
          canManageVersionBadge={isExactTuturuuuDotComEmail(user?.email)}
        />
      )}
      {activeTab === 'sidebar' && (
        <SharedSidebarSettings useSidebar={useSidebar} />
      )}
    </SettingsDialogShell>
  );
}
