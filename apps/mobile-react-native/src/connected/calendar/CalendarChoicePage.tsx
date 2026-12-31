import React from 'react';
import {
  type CalendarChoice,
  type CalendarChoiceGroup,
  CalendarChoiceScreen,
} from '../../features/calendar/CalendarChoiceScreen';
import type { CalendarFailure } from '../../data/calendar-api';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../../l10n';
import type {
  CalendarController,
  CalendarState,
} from '../../state/calendar-controller';
import type { ScreenStatus } from '../../ui';
import { providerLabel } from './calendarItems';
import { reasonOf } from './calendarView';
import { useHardwareBack } from './useHardwareBack';

/** What a refusal means for one switch; anything else says why it failed. */
const problems: Partial<Record<CalendarFailure, MessageKey>> = {
  forbidden: 'calendarSwitchForbidden',
  gone: 'calendarSwitchGone',
  unconfirmed: 'calendarSwitchUnconfirmed',
};

/** The group of the workspace's own calendars. Others are accounts. */
const OWN = 'workspace';

/** An address is a readable name only for the person's own account. */
const hasReadableName = (
  name: string,
  accounts: CalendarState['accounts']
): boolean =>
  !name.includes('@') ||
  accounts?.some((own) => own.name.toLowerCase() === name.toLowerCase()) ===
    true;

/**
 * The switches the website has: every calendar of the workspace, and those of
 * the accounts this person connected.
 */
function groupsOf(
  { sources, accounts, switches }: CalendarState,
  locale: Locale
): CalendarChoiceGroup[] {
  if (!sources) return [];
  const m = getMessages(locale);
  const choiceOf = (
    source: { key: string; name: string; enabled: boolean },
    locked: boolean
  ): CalendarChoice => {
    const open = switches.get(source.key);
    const failure = open?.failure;
    return {
      key: source.key,
      name: source.name || m.calendarSourceOther,
      enabled: source.enabled,
      locked,
      saving: open !== undefined && !failure,
      problem: failure ? m[problems[failure] ?? reasonOf(failure)] : null,
    };
  };
  return [
    {
      key: OWN,
      title: m.calendarChooseOwn,
      choices: sources.calendars.map((calendar) =>
        choiceOf(
          hasReadableName(calendar.name, accounts)
            ? calendar
            : { ...calendar, name: '' },
          calendar.locked
        )
      ),
    },
    ...(accounts ?? []).map(({ id, provider, name }) => ({
      key: id,
      title: [providerLabel(provider, locale), name]
        .filter(Boolean)
        .join(' · '),
      choices: sources.connections
        .filter(({ accountId }) => accountId === id)
        .map((calendar) => choiceOf(calendar, false)),
    })),
  ].filter(({ choices }) => choices.length > 0);
}

export function CalendarChoicePage({
  controller,
  state,
  locale,
  refreshing,
  onRefresh,
  onBack,
}: {
  readonly controller: CalendarController;
  readonly state: CalendarState;
  readonly locale: Locale;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onBack: () => void;
}) {
  useHardwareBack(onBack);
  const m = getMessages(locale);
  const { sources, sourcesFailed, accounts, accountsFailure } = state;
  const groups = groupsOf(state, locale);
  const reason = accountsFailure ? m[reasonOf(accountsFailure)] : undefined;

  const status = ((): ScreenStatus => {
    if (!sources) return sourcesFailed ? 'error' : 'loading';
    if (!accounts && !accountsFailure) return 'loading';
    return groups.length > 0 || accountsFailure ? 'ready' : 'empty';
  })();
  const banner = (() => {
    if (accountsFailure === 'offline') return null;
    if (accountsFailure) {
      return formatMessage(m.calendarChooseAccountsFailed, {
        reason: reason ?? '',
      });
    }
    return sourcesFailed ? m.calendarChooseFailed : null;
  })();

  return (
    <CalendarChoiceScreen
      status={status}
      offline={accountsFailure === 'offline'}
      errorBanner={banner}
      errorDescription={reason}
      locale={locale}
      groups={groups}
      refreshing={refreshing}
      onRefresh={onRefresh}
      onRetry={onRefresh}
      onBack={onBack}
      onSwitch={(group, { key }, enabled) =>
        void controller.setSwitch({
          list: group === OWN ? 'calendars' : 'connections',
          key,
          enabled,
        })
      }
    />
  );
}
