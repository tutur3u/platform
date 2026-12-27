import { ArrowUpRight, LogIn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { leaveFor, useAppFacts } from './mac-api';
import { NotLoaded } from './not-loaded';
import { useProfile } from './profile-query';

export default function Profile() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  const profile = useProfile();
  const show = facts?.signedIn === true && facts.isHere === false;
  const value = show && profile.isSuccess ? profile.data : null;
  return (
    <SettingsColumn>
      <SettingsSection title={t('notices.account')}>
        {facts?.signedIn === false ? (
          <SettingsRow label={t('notices.signIn')}>
            <Button
              size="sm"
              type="button"
              onClick={() => void leaveFor({ to: 'sign-in' })}
            >
              <LogIn aria-hidden="true" />
              {t('notices.signInNow')}
            </Button>
          </SettingsRow>
        ) : show ? (
          <>
            <SettingsRow label={t('profileSettings.name')}>
              <bdi className="wrap-anywhere">{value?.name || '—'}</bdi>
            </SettingsRow>
            <SettingsRow label={t('profileSettings.email')}>
              <bdi className="wrap-anywhere">{value?.email || '—'}</bdi>
            </SettingsRow>
          </>
        ) : (
          <p className="p-4 text-muted-foreground text-sm">
            {t('profileSettings.local')}
          </p>
        )}
      </SettingsSection>
      {show && (
        <>
          <SettingsSection title={t('profileSettings.security')}>
            <SettingsRow label={t('profileSettings.credentials')}>
              <Button asChild variant="outline" size="sm">
                <a
                  href="https://tuturuuu.com/personal?settingsDialog=open&settingsTab=security"
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('profileSettings.browser')}
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </Button>
            </SettingsRow>
          </SettingsSection>
          <NotLoaded
            isAsking={profile.isFetching}
            again={() => void profile.refetch()}
          >
            {profile.isError && t('frame.failed')}
          </NotLoaded>
        </>
      )}
    </SettingsColumn>
  );
}
