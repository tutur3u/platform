import { ArrowUpRight, LogIn, User } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { leaveFor, useAppFacts } from './mac-api';
import { NotLoaded } from './not-loaded';
import { usePublicProfile } from './profile-query';

/** What others see of the account that is signed in. */
export default function PublicProfile() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  const profile = usePublicProfile();
  const show = facts?.signedIn !== false;
  const value = show && profile.isSuccess ? profile.data : null;
  if (!show)
    return (
      <SettingsColumn>
        <SettingsSection title={t('profileSettings.publicProfile')}>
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
        </SettingsSection>
      </SettingsColumn>
    );
  return (
    <SettingsColumn>
      <SettingsSection
        title={t('profileSettings.publicProfile')}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void leaveFor({ to: 'account', page: 'publicProfile' })
            }
          >
            {t('profileSettings.change')}
            <ArrowUpRight aria-hidden="true" />
          </Button>
        }
      >
        <SettingsRow label={t('profileSettings.picture')}>
          {value?.picture ? (
            <img
              src={value.picture}
              alt=""
              className="size-12 rounded-full object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground"
            >
              <User className="size-5" />
            </span>
          )}
        </SettingsRow>
        <SettingsRow label={t('profileSettings.name')}>
          <bdi className="wrap-anywhere">{value?.name || '—'}</bdi>
        </SettingsRow>
        <SettingsRow label={t('profileSettings.handle')}>
          <bdi className="wrap-anywhere">
            {value?.handle ? `@${value.handle}` : '—'}
          </bdi>
        </SettingsRow>
        <SettingsRow label={t('profileSettings.bio')} wide>
          <p dir="auto" className="wrap-anywhere whitespace-pre-wrap text-sm">
            {value?.bio || '—'}
          </p>
        </SettingsRow>
      </SettingsSection>
      <NotLoaded
        isAsking={profile.isFetching}
        again={() => void profile.refetch()}
      >
        {profile.isError && t('frame.failed')}
      </NotLoaded>
    </SettingsColumn>
  );
}
