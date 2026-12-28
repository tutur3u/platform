import { LogIn } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { type ReactNode, useState } from 'react';
import {
  APP_CHOICES,
  type AppChoice,
  type ChoosingApp,
  choicesOf,
  isValueOf,
} from '../../../../../src/shared/choices/calls';
import { NotKnown } from '../../components/not-known';
import {
  SettingsRow,
  SettingsSection,
} from '../../components/settings-section';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { SettingsColumn } from '../settings/column';
import { NotLoaded } from '../settings/not-loaded';
import { useAppChoices } from './choices-api';

/** These say more than their name can. */
const HINTS: Partial<Record<AppChoice, MessageKey>> = {
  'tasks.drafts': 'choices.tasks.drafts.hint',
  'tasks.reviewDates': 'choices.tasks.reviewDates.hint',
  'calendar.lunar': 'choices.calendar.lunar.hint',
  'contacts.link': 'choices.contacts.link.hint',
  'contacts.groups': 'choices.contacts.groups.hint',
  'contacts.attention': 'choices.contacts.attention.hint',
};
const isYesNo = (choice: AppChoice) =>
  (APP_CHOICES[choice] as readonly string[]).includes('yes');

/**
 * What the account has chosen for one app. Every row is there at once, and each
 * works as soon as its answer is there. What is not known, not saved yet or
 * failed alone is said beside the name of the row, and a failure of them all
 * stands at the end, below `children`, so nothing moves.
 */
export function ChoiceRows({
  app,
  children,
}: {
  app: ChoosingApp;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const {
    signedIn,
    valueOf,
    isSaving,
    isReady,
    failure,
    hasFailed,
    isAsking,
    again,
    choose,
    signIn,
  } = useAppChoices(app);
  /** Its switch takes the place of the one in the middle, and the keyboard goes with it. */
  const [turnedOn, setTurnedOn] = useState<AppChoice | null>(null);

  function control(choice: AppChoice, label: string): ReactNode {
    const value = valueOf(choice);
    const canChange = isReady(choice);
    // The account may hold a value that this app doesn't know. It stays until somebody chooses one here.
    if (isYesNo(choice))
      return value === undefined ? (
        <NotKnown
          label={`${label}: ${t(canChange ? 'choices.turnOn' : hasFailed(choice) ? 'choices.rowFailed' : 'choices.unknown')}`}
          onTurnOn={
            canChange
              ? () => {
                  setTurnedOn(choice);
                  choose(choice, 'yes');
                }
              : undefined
          }
        />
      ) : (
        <Switch
          autoFocus={turnedOn === choice}
          aria-label={label}
          checked={value === 'yes'}
          disabled={!canChange}
          onCheckedChange={(on) => choose(choice, on ? 'yes' : 'no')}
        />
      );
    const isSilent =
      choice === 'tasks.volume' && valueOf('tasks.sounds') === 'no';
    return (
      <Select
        value={value ?? ''}
        disabled={!canChange || isSilent}
        onValueChange={(next) => {
          if (isValueOf(choice, next)) choose(choice, next);
        }}
      >
        <SelectTrigger aria-label={label} className="w-44">
          <SelectValue
            placeholder={t(canChange ? 'choices.pick' : 'choices.unknown')}
          />
        </SelectTrigger>
        <SelectContent>
          {APP_CHOICES[choice].map((one) => (
            <SelectItem key={one} value={one}>
              {t(`choices.value.${one}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  function name(choice: AppChoice, label: string): ReactNode {
    const failed = hasFailed(choice);
    const answered = isReady(choice);
    // A list that waits says so itself.
    const isUnknown =
      valueOf(choice) === undefined && (answered || isYesNo(choice));
    const words = failed
      ? t('choices.rowFailed')
      : isSaving(choice)
        ? t('choices.saving')
        : isUnknown && t(answered ? 'choices.notKnown' : 'choices.unknown');
    return (
      <span className="flex flex-wrap items-baseline gap-x-2">
        {label}
        <span role="status" className="font-normal text-muted-foreground">
          {words}
        </span>
        {failed && (
          <button
            type="button"
            aria-label={`${t('choices.again')}: ${label}`}
            aria-busy={isAsking}
            onClick={again}
            className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-busy:opacity-60"
          >
            {t('choices.again')}
          </button>
        )}
      </span>
    );
  }

  return (
    <SettingsColumn>
      <SettingsSection
        id={`${app}-account`}
        title={t('choices.account')}
        description={t('choices.accountHint')}
      >
        {signedIn === false ? (
          <SettingsRow label={t('choices.signIn')}>
            <Button type="button" size="sm" onClick={signIn}>
              <LogIn aria-hidden="true" />
              {t('choices.signInNow')}
            </Button>
          </SettingsRow>
        ) : (
          choicesOf(app).map((choice) => {
            const label = t(`choices.${choice}`);
            const hint = HINTS[choice];
            return (
              <SettingsRow
                key={choice}
                label={name(choice, label)}
                hint={hint && t(hint)}
              >
                {control(choice, label)}
              </SettingsRow>
            );
          })
        )}
      </SettingsSection>
      {children}
      {signedIn !== false && (
        <NotLoaded isAsking={isAsking} again={again}>
          {failure && t(`choices.${failure}`)}
        </NotLoaded>
      )}
    </SettingsColumn>
  );
}
