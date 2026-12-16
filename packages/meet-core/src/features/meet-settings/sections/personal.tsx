'use client';

import { useQuery } from '@tanstack/react-query';
import { getCurrentUserProfile } from '@tuturuuu/internal-api';
import {
  isAccountSettingsTab,
  SatelliteAccountSettingsPanel,
  satelliteProfileQueryKey,
} from '@tuturuuu/satellite/account-settings';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { SkeletonCard } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { TTR_URL } from '../../../constants/common';
import { CallProfileSettings } from '../../call/components/call-profile-settings';
import { DeviceSettings } from '../../call/components/device-settings';
import type { MeetSettingsSurface } from '../surface';
import { AppearancePage } from './appearance';
import { ConnectionPage } from './connection';
import { InsightsPage } from './insights';
import { MyMiraPage } from './my-mira';
import { SignInMessage } from './sign-in-message';

/** The shared account pages; room pages read the account they do not have. */
function AccountPage({
  tab,
  account,
}: {
  tab: string;
  account: NonNullable<MeetSettingsSurface['account']>;
}) {
  const t = useTranslations('meet.settings');
  const profile = useQuery({
    queryKey: [...satelliteProfileQueryKey],
    queryFn: () => getCurrentUserProfile(),
    enabled: !account.user,
    staleTime: 30_000,
  });
  const user = account.user ?? profile.data;
  if (user)
    return (
      <SatelliteAccountSettingsPanel
        activeTab={tab}
        centralUrl={TTR_URL}
        user={user}
      />
    );
  if (!profile.isError) return <SkeletonCard />;
  return (
    <SettingsSection>
      <SettingsSectionMessage
        tone="error"
        action={
          <Button
            type="button"
            variant="outline"
            onClick={() => void profile.refetch()}
          >
            {t('retry')}
          </Button>
        }
      >
        {t('load_failed')}
      </SettingsSectionMessage>
    </SettingsSection>
  );
}

/** The pages that never depend on which meeting a change applies to. */
export function PersonalPage({
  tab,
  surface,
}: {
  tab: string;
  surface: MeetSettingsSurface;
}) {
  const { account, call, siteKey } = surface;
  if (isAccountSettingsTab(tab)) {
    // A guest's name is the one the host admitted.
    if (!account) return <SignInMessage />;
    // In the call the name form also renames this person for everyone there.
    if (tab === 'profile' && call)
      return <CallProfileSettings room={call.room} siteKey={siteKey} />;
    return <AccountPage tab={tab} account={account} />;
  }
  switch (tab) {
    case 'appearance':
      return <AppearancePage {...surface} />;
    case 'my_mira':
      return <MyMiraPage {...surface} />;
    case 'devices':
      return <DeviceSettings surface={surface} />;
    case 'connection':
      return <ConnectionPage {...surface} />;
    case 'insights':
      return <InsightsPage {...surface} />;
    default:
      return null;
  }
}
