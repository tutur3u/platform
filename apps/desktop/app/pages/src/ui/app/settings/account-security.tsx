import { LogIn, LogOut } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { AccountPage } from '../../../../../src/shared/settings';
import { SettingsColumn } from './column';
import { leaveFor, useAppFacts } from './mac-api';
import { NotLoaded } from './not-loaded';
import { useProfile } from './profile-query';

/** On the website, in the window behind Settings, where the account is signed in. */
const PAGES = ['accounts'] as const satisfies readonly AccountPage[];

function AccountPages() {
  const { t } = useI18n();
  return (
    <>
      {PAGES.map((page) => (
        <SettingsRow key={page} label={t(`profileSettings.${page}`)}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${t('profileSettings.open')}: ${t(`profileSettings.${page}`)}`}
            onClick={() => void leaveFor({ to: 'account', page })}
          >
            {t('profileSettings.open')}
          </Button>
        </SettingsRow>
      ))}
      <SettingsRow label={t('profileSettings.signOut')}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void leaveFor({ to: 'account', page: 'signOut' })}
        >
          <LogOut aria-hidden="true" />
          {t('profileSettings.signOut')}
        </Button>
      </SettingsRow>
    </>
  );
}

export default function Profile() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  const profile = useProfile();
  const show = facts?.signedIn !== false;
  const value = show && profile.isSuccess ? profile.data : null;
  return (
    <SettingsColumn>
      <SettingsSection title={t('notices.account')}>
        {!show ? (
          <SettingsRow label={t('profileSettings.signedOut')}>
            <Button
              size="sm"
              type="button"
              onClick={() => void leaveFor({ to: 'sign-in' })}
            >
              <LogIn aria-hidden="true" />
              {t('notices.signInNow')}
            </Button>
          </SettingsRow>
        ) : (
          <>
            <SettingsRow label={t('profileSettings.name')}>
              <bdi className="wrap-anywhere">{value?.name || '—'}</bdi>
            </SettingsRow>
            <SettingsRow label={t('profileSettings.email')}>
              <bdi className="wrap-anywhere">{value?.email || '—'}</bdi>
            </SettingsRow>
          </>
        )}
        {facts?.signedIn === true && <AccountPages />}
      </SettingsSection>
      {show && (
        <NotLoaded
          isAsking={profile.isFetching}
          again={() => void profile.refetch()}
        >
          {profile.isError && t('frame.failed')}
        </NotLoaded>
      )}
    </SettingsColumn>
  );
}
