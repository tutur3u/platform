import React, { useState } from 'react';
import { ScrollView } from 'react-native';
import type { DateSettings } from '../../data/account-settings-api';
import { TimezonePickerSheet } from '../../features/settings/TimezonePickerSheet';
import { formatTimezoneLabel } from '../../features/settings/timezoneLogic';
import { getMessages, type Locale } from '../../l10n';
import type { FirstDayOfWeekPreference } from '../../logic/shared/firstDayOfWeek';
import type {
  Loaded,
  SaveProblem,
} from '../../state/account-settings-controller';
import { ListRow, Screen, ScreenStateGate, Section, useTheme } from '../../ui';
import { useBack } from '../shell/useBack';
import { useReload } from '../shell/useReload';
import { accountChangeProblem, accountGate } from './accountMessages';
import { type Choice, ChoiceSheet } from './ChoiceSheet';

/** The settings that follow the person to every device. */
export function SettingsPage({
  scopeKey,
  dates,
  saving,
  locale,
  load,
  onSave,
  onClose,
}: {
  readonly scopeKey: string;
  readonly dates: Loaded<DateSettings>;
  readonly saving: boolean;
  readonly locale: Locale;
  readonly load: () => Promise<void>;
  readonly onSave: (
    change: Partial<DateSettings>
  ) => Promise<SaveProblem | null>;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [open, setOpen] = useState<keyof DateSettings | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useReload(load, { onlyOnReturn: true });
  useBack(onClose);

  const show = (setting: keyof DateSettings) => () => {
    setProblem(null);
    setOpen(setting);
  };
  const close = () => setOpen(null);
  const save = async (change: Partial<DateSettings>) => {
    setProblem(null);
    const failed = await onSave(change);
    if (failed) setProblem(accountChangeProblem(failed, locale));
    else close();
  };

  const { value } = dates;
  const days: readonly Choice<FirstDayOfWeekPreference>[] = [
    {
      value: 'auto',
      label: m.settingsTimezoneAuto,
      description: m.settingsFirstDayAutoDescription,
    },
    { value: 'monday', label: m.settingsFirstDayMonday },
    { value: 'saturday', label: m.settingsFirstDaySaturday },
    { value: 'sunday', label: m.settingsFirstDaySunday },
  ];
  return (
    <Screen
      testID="settingsPage"
      title={m.settingsTitle}
      onBack={onClose}
      backLabel={m.navBack}
    >
      <ScreenStateGate {...accountGate(dates, () => void load(), locale)}>
        {value ? (
          <ScrollView contentContainerStyle={{ padding: theme.mobile.gutter }}>
            <Section>
              <ListRow
                testID="setting-timeZone"
                title={m.settingsTimeZoneGroup}
                subtitle={
                  value.timeZone === 'auto'
                    ? m.settingsTimezoneAuto
                    : formatTimezoneLabel(value.timeZone, { locale })
                }
                showChevron
                divider
                onPress={show('timeZone')}
              />
              <ListRow
                testID="setting-firstDay"
                title={m.settingsFirstDayOfWeek}
                subtitle={labelOf(days, value.firstDay)}
                showChevron
                onPress={show('firstDay')}
              />
            </Section>
          </ScrollView>
        ) : null}
      </ScreenStateGate>
      {value ? (
        <>
          <TimezonePickerSheet
            scopeKey={scopeKey}
            visible={open === 'timeZone'}
            workspace={false}
            selected={value.timeZone}
            saving={saving}
            errorBanner={problem}
            locale={locale}
            onSelect={(timeZone) => void save({ timeZone })}
            onClose={close}
          />
          <ChoiceSheet
            visible={open === 'firstDay'}
            title={m.settingsFirstDayOfWeek}
            choices={days}
            selected={value.firstDay}
            saving={saving}
            problem={problem}
            locale={locale}
            onChoose={(firstDay) => void save({ firstDay })}
            onClose={close}
          />
        </>
      ) : null}
    </Screen>
  );
}

const labelOf = <T extends string>(choices: readonly Choice<T>[], value: T) =>
  choices.find((choice) => choice.value === value)?.label;
