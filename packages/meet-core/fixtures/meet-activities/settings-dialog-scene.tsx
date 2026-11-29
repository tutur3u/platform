import { Sparkles } from '@tuturuuu/icons';
import { SatelliteSettingsDialogHost } from '@tuturuuu/satellite/user-nav-client';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { NuqsAdapter } from 'nuqs/adapters/react';
import { MiraSettings } from '../../../../apps/meet/src/runtime/mira-settings';

export const SETTINGS_SCENE_ACCOUNT_ID = '00000000-0000-4000-8000-0000000000a1';

const user = {
  display_name: 'Fixture Person',
  email: 'fixture@example.com',
  id: SETTINGS_SCENE_ACCOUNT_ID,
} as WorkspaceUser;

/**
 * Meet's settings dialog through the shared satellite host, with the Mira
 * account tab, mounted by `settings.html`. The browser
 * check serves `/api/meet-mira/account` itself.
 */
export function SettingsDialogScene({ miraLabel }: { miraLabel: string }) {
  return (
    <NuqsAdapter>
      <SatelliteSettingsDialogHost
        accountSettingsTab={{
          content: <MiraSettings accountId={SETTINGS_SCENE_ACCOUNT_ID} />,
          hideContentHeader: true,
          icon: Sparkles,
          label: miraLabel,
          name: 'mira',
        }}
        canManageVersionBadge={false}
        centralUrl="http://127.0.0.1:5213"
        user={user}
      />
    </NuqsAdapter>
  );
}
