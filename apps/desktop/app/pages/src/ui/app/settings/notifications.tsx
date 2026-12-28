import { LogIn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { CHOICES, type Choice } from '../../../../../src/shared/notices/calls';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { useNotices } from '../notices/notices-api';
import { SettingsColumn } from './column';
import { NotLoaded } from './not-loaded';

/** These two count only while emails come at all. */
const isPartOfEmail = (choice: Choice) =>
  choice === 'workspace_activity/email' || choice === 'security_alerts/email';

/** A switch that stands in the middle, because nobody knows yet which way it is. */
function NotKnown({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex h-5 w-9 shrink-0 items-center justify-center rounded-full bg-input opacity-50"
    >
      <span className="size-4 rounded-full bg-background" />
    </span>
  );
}

/** Why the choices can't be changed now. */
const failureOf = (isKnown: boolean) =>
  navigator.onLine
    ? isKnown
      ? 'notices.old'
      : 'notices.failed'
    : isKnown
      ? 'notices.offlineOld'
      : 'notices.offline';

/**
 * Settings, Notifications. Every row is there at once, and each switch works as
 * soon as the account has answered. What isn't known or not saved yet is said
 * beside the name of the row, and a failure stands at the end, so nothing moves.
 */
export default function Notifications() {
  const { t } = useI18n();
  const {
    signedIn,
    shown,
    isSaving,
    isReady,
    hasFailed,
    isAsking,
    again,
    choose,
    signIn,
  } = useNotices();
  return (
    <SettingsColumn>
      <SettingsSection
        id="notices-account"
        title={t('notices.account')}
        description={t('notices.accountHint')}
      >
        {signedIn === false ? (
          <SettingsRow label={t('notices.signIn')}>
            <Button type="button" size="sm" onClick={signIn}>
              <LogIn aria-hidden="true" />
              {t('notices.signInNow')}
            </Button>
          </SettingsRow>
        ) : (
          // One line for each, also on a narrow page, so that nothing moves when the answer comes.
          <div className="divide-y [&>.settings-row]:flex-row [&>.settings-row]:items-center [&>.settings-row]:justify-between">
            {CHOICES.map((choice) => {
              const label = t(`notices.${choice}`);
              const isIdle =
                isPartOfEmail(choice) &&
                shown?.['email_notifications/email'] === false;
              return (
                <SettingsRow
                  key={choice}
                  label={
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      {label}
                      <span
                        role="status"
                        className="font-normal text-muted-foreground"
                      >
                        {isSaving(choice)
                          ? t('notices.saving')
                          : !shown && t('notices.unknown')}
                      </span>
                    </span>
                  }
                >
                  {shown ? (
                    <Switch
                      aria-label={label}
                      checked={shown[choice]}
                      disabled={!isReady || isIdle}
                      onCheckedChange={(on) => choose(choice, on)}
                    />
                  ) : (
                    <NotKnown label={`${label}: ${t('notices.unknown')}`} />
                  )}
                </SettingsRow>
              );
            })}
          </div>
        )}
      </SettingsSection>
      {signedIn !== false && (
        <NotLoaded isAsking={isAsking} again={again}>
          {hasFailed && t(failureOf(shown !== null))}
        </NotLoaded>
      )}
    </SettingsColumn>
  );
}
