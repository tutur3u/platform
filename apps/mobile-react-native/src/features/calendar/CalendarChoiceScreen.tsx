import React from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Screen,
  ScreenStateGate,
  type ScreenStatus,
  Section,
  Switch,
  Text,
  useTheme,
} from '../../ui';

export interface CalendarChoice {
  readonly key: string;
  readonly name: string;
  readonly enabled: boolean;
  /** This person may not switch it. */
  readonly locked: boolean;
  readonly saving: boolean;
  /** Why the last change was not saved. */
  readonly problem: string | null;
}

export interface CalendarChoiceGroup {
  readonly key: string;
  readonly title: string;
  readonly choices: readonly CalendarChoice[];
}

export interface CalendarChoiceScreenProps {
  readonly status: ScreenStatus;
  readonly offline?: boolean;
  readonly errorBanner?: string | null;
  readonly errorDescription?: string;
  readonly locale?: Locale;
  readonly groups: readonly CalendarChoiceGroup[];
  readonly refreshing?: boolean;
  readonly onRefresh?: () => void;
  readonly onSwitch: (
    group: string,
    choice: CalendarChoice,
    enabled: boolean
  ) => void;
  readonly onRetry?: () => void;
  readonly onBack: () => void;
}

/** Shows or hides the calendars of a workspace. */
export function CalendarChoiceScreen({
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  groups,
  refreshing = false,
  onRefresh,
  onSwitch,
  onRetry,
  onBack,
}: CalendarChoiceScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const hasLocked = groups.some(({ choices }) =>
    choices.some(({ locked }) => locked)
  );

  return (
    <Screen title={m.calendarChoose} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={groups.length > 0}
        errorBanner={errorBanner}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.calendarChooseEmpty,
          errorTitle: m.calendarChooseFailed,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          testID="calendar-choice-list"
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            gap: theme.space['4'],
          }}
        >
          <Text variant="body-sm" tone="muted">
            {m.calendarChooseNote}
          </Text>
          {groups.map(({ key: group, title, choices }) => (
            <Section key={group} title={title}>
              {choices.map((choice) => (
                <Switch
                  key={choice.key}
                  testID={`calendar-switch-${choice.key}`}
                  label={choice.name}
                  description={
                    choice.saving
                      ? m.calendarChooseSaving
                      : (choice.problem ?? undefined)
                  }
                  accessibilityLabel={[choice.name, choice.problem]
                    .filter(Boolean)
                    .join('. ')}
                  value={choice.enabled}
                  disabled={choice.locked || choice.saving}
                  onValueChange={(enabled) => onSwitch(group, choice, enabled)}
                  style={{ paddingHorizontal: theme.space['4'] }}
                />
              ))}
            </Section>
          ))}
          {hasLocked ? (
            <Text variant="body-sm" tone="muted">
              {m.calendarChooseLocked}
            </Text>
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
