import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  ListRow,
  Section,
  Select,
  Switch,
  useTheme,
  type SelectOption,
} from '../../ui';
import type {
  MailAfterArchive,
  MailMessageAppearanceMode,
  MailPrimaryAction,
  MailReadingPreferencesValue,
} from './mailSettingsTypes';

export interface MailSettingsReadingSectionProps {
  locale: Locale;
  preferences: MailReadingPreferencesValue;
  onChangePreferences?: (next: MailReadingPreferencesValue) => void;
  showSwipeActions: boolean;
  onOpenSwipeActions: () => void;
  onOpenKeyboardShortcuts: () => void;
  disabled?: boolean;
}

export function MailSettingsReadingSection({
  locale,
  preferences,
  onChangePreferences,
  showSwipeActions,
  onOpenSwipeActions,
  onOpenKeyboardShortcuts,
  disabled = false,
}: MailSettingsReadingSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const afterArchiveOptions = useMemo<
    readonly SelectOption<MailAfterArchive>[]
  >(
    () => [
      { value: 'next', label: m.mailAfterArchiveNext },
      { value: 'list', label: m.mailAfterArchiveList },
    ],
    [m.mailAfterArchiveList, m.mailAfterArchiveNext]
  );

  const appearanceOptions = useMemo<
    readonly SelectOption<MailMessageAppearanceMode>[]
  >(
    () => [
      { value: 'auto', label: m.mailAppearanceAppTheme },
      { value: 'dark', label: m.settingsThemeDark },
      { value: 'original', label: m.mailAppearanceOriginal },
      { value: 'light', label: m.settingsThemeLight },
    ],
    [
      m.mailAppearanceAppTheme,
      m.mailAppearanceOriginal,
      m.settingsThemeDark,
      m.settingsThemeLight,
    ]
  );

  const defaultActionOptions = useMemo<
    readonly SelectOption<MailPrimaryAction>[]
  >(
    () => [
      { value: 'archive', label: m.mailArchive },
      { value: 'trash', label: m.commonDelete },
      { value: 'markUnread', label: m.mailMarkUnread },
    ],
    [m.commonDelete, m.mailArchive, m.mailMarkUnread]
  );

  const controlsDisabled = disabled || !onChangePreferences;

  const update = <K extends keyof MailReadingPreferencesValue>(
    key: K,
    value: MailReadingPreferencesValue[K]
  ) => {
    onChangePreferences?.({ ...preferences, [key]: value });
  };

  return (
    <Section title={m.mailSettingsReadingGroup}>
      <View
        style={[
          styles.fieldGroup,
          {
            padding: theme.space['4'],
            gap: theme.space['3'],
            borderBottomColor: theme.colors.border,
          },
        ]}
      >
        <Select<MailAfterArchive>
          testID="mail-settings-after-archive"
          label={m.mailAfterArchive}
          value={preferences.afterArchive}
          options={afterArchiveOptions}
          placeholder={m.mailSelectAfterArchivePlaceholder}
          closeLabel={m.commonClose}
          disabled={controlsDisabled}
          onChange={(value) => update('afterArchive', value)}
        />

        <Switch
          testID="mail-settings-keyboard-shortcuts"
          label={m.mailKeyboardShortcuts}
          value={preferences.keyboardEnabled}
          disabled={controlsDisabled}
          onValueChange={(value) => update('keyboardEnabled', value)}
        />
      </View>

      <ListRow
        testID="mail-settings-keyboard-reference"
        title={m.mailKeyboardReference}
        leadingIcon="help-circle-outline"
        showChevron
        divider
        disabled={disabled}
        onPress={onOpenKeyboardShortcuts}
      />

      <View
        style={[
          styles.fieldGroup,
          {
            padding: theme.space['4'],
            gap: theme.space['3'],
            borderBottomColor: theme.colors.border,
            borderBottomWidth: showSwipeActions ? StyleSheet.hairlineWidth : 0,
          },
        ]}
      >
        <Select<MailMessageAppearanceMode>
          testID="mail-settings-appearance"
          label={m.mailMessageAppearance}
          value={preferences.appearance}
          options={appearanceOptions}
          placeholder={m.mailSelectAppearancePlaceholder}
          closeLabel={m.commonClose}
          disabled={controlsDisabled}
          onChange={(value) => update('appearance', value)}
        />

        <Switch
          testID="mail-settings-load-images"
          label={m.mailLoadImages}
          description={m.mailLoadImagesDescription}
          value={preferences.showRemoteImages}
          disabled={controlsDisabled}
          onValueChange={(value) => update('showRemoteImages', value)}
        />

        <Select<MailPrimaryAction>
          testID="mail-settings-default-action"
          label={m.mailDefaultAction}
          value={preferences.primaryAction}
          options={defaultActionOptions}
          placeholder={m.mailSelectDefaultActionPlaceholder}
          closeLabel={m.commonClose}
          disabled={controlsDisabled}
          onChange={(value) => update('primaryAction', value)}
        />
      </View>

      {showSwipeActions ? (
        <ListRow
          testID="mail-settings-swipe-actions"
          title={m.mailSwipeActions}
          leadingIcon="swap-horizontal-outline"
          showChevron
          disabled={disabled}
          onPress={onOpenSwipeActions}
        />
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  fieldGroup: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
