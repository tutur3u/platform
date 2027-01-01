import { ArrowUpRight, LogIn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { SignedIn } from '../../../../../src/shared/account-security';
import { DateText } from '../../components/date-text';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { SettingsColumn } from './column';
import { leaveFor, useAppFacts } from './mac-api';
import { NotLoaded } from './not-loaded';
import { useFactors, useSessions } from './profile-query';

/** As many as one looks over. The others come with a click. */
const FEW = 10;

function useClientName() {
  const { t } = useI18n();
  return ({ kind, name, system }: SignedIn) => {
    const client =
      name ||
      t(
        kind === 'app'
          ? 'securitySettings.mobileApp'
          : kind === 'desktop-app'
            ? 'securitySettings.desktopApp'
            : 'securitySettings.unknown'
      );
    return system ? `${client} · ${system}` : client;
  };
}

function Sessions() {
  const { t } = useI18n();
  const nameOf = useClientName();
  const answer = useSessions();
  const [isWhole, setWhole] = useState(false);
  const all = answer.isSuccess ? answer.data.sessions : [];
  const total = answer.isSuccess ? answer.data.total : 0;
  return (
    <SettingsSection title={t('securitySettings.sessions')}>
      {all.length === 0 && (
        <SettingsRow label={t('securitySettings.current')}>—</SettingsRow>
      )}
      {(isWhole ? all : all.slice(0, FEW)).map((one, index) => (
        <SettingsRow key={index} label={nameOf(one)}>
          <span className="text-muted-foreground text-sm">
            {one.isCurrent ? (
              t('securitySettings.current')
            ) : one.lastAt ? (
              <DateText value={one.lastAt} />
            ) : (
              '—'
            )}
          </span>
        </SettingsRow>
      ))}
      {!isWhole && all.length > FEW && (
        <SettingsRow label={t('securitySettings.total', { n: total })}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setWhole(true)}
          >
            {t('notifications.showAll')}
          </Button>
        </SettingsRow>
      )}
    </SettingsSection>
  );
}

function SignIn() {
  const { t } = useI18n();
  const { factors, again, isAsking, isFailed } = useSignIn();
  return (
    <>
      <SettingsSection title={t('profileSettings.security')}>
        <SettingsRow
          label={t('securitySettings.authenticator')}
          hint={factors
            ?.map(({ name }) => name)
            .filter(Boolean)
            .join(', ')}
        >
          {factors
            ? t(factors.length ? 'choices.value.yes' : 'choices.value.no')
            : '—'}
        </SettingsRow>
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
      <Sessions />
      <NotLoaded isAsking={isAsking} again={again}>
        {isFailed && t('frame.failed')}
      </NotLoaded>
    </>
  );
}

function useSignIn() {
  const factors = useFactors();
  const sessions = useSessions();
  const both = [factors, sessions];
  return {
    factors: factors.isSuccess ? factors.data : null,
    isAsking: both.some((one) => one.isFetching),
    isFailed: both.some((one) => one.isError),
    again: () => {
      for (const one of both) if (one.isError) void one.refetch();
    },
  };
}

/** How the account is protected, and where it is signed in. */
export default function Security() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  if (facts?.signedIn !== false)
    return (
      <SettingsColumn>
        <SignIn />
      </SettingsColumn>
    );
  return (
    <SettingsColumn>
      <SettingsSection title={t('profileSettings.security')}>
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
}
