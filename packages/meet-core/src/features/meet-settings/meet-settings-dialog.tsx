'use client';

import { SettingsDialogShell } from '@tuturuuu/ui/custom/settings-dialog-shell';
import { useState } from 'react';
import {
  type MeetSettingsPageId,
  resolveMeetSettingsTab,
  SCOPED_PAGES,
} from './pages';
import { ScopedPage } from './scoped-page';
import { PersonalPage } from './sections/personal';
import type { MeetSettingsSurface } from './surface';
import { useSettingsNav } from './use-settings-nav';

/**
 * Every Meet setting, with the same pages, names and controls wherever it was
 * opened. A control someone cannot change is disabled and says why.
 */
export function MeetSettingsDialog({
  surface,
  defaultTab,
}: {
  surface: MeetSettingsSurface;
  /** The page a link or control asked for. */
  defaultTab?: string | null;
}) {
  const [initial] = useState(() =>
    resolveMeetSettingsTab(defaultTab, {
      place: surface.place,
      manager: surface.workspace?.canManage === true,
      host: surface.meeting?.host === true,
      signedIn: !!surface.account,
    })
  );
  const [tab, setTab] = useState(initial.tab);
  const [scope, setScope] = useState(initial.scope);
  const navItems = useSettingsNav(!!surface.account);
  const scoped = SCOPED_PAGES.includes(tab as MeetSettingsPageId);
  return (
    <SettingsDialogShell
      activeTab={tab}
      keyboardNavigation
      navItems={navItems}
      onActiveTabChange={setTab}
    >
      {scoped ? (
        <ScopedPage
          page={tab as MeetSettingsPageId}
          scope={scope}
          surface={surface}
          onScopeChange={setScope}
        />
      ) : (
        <PersonalPage tab={tab} surface={surface} />
      )}
    </SettingsDialogShell>
  );
}
