import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Tabs,
  Text,
  createTheme,
  useTheme,
  type ScreenStatus,
  type SorbetDensity,
  type SorbetPreset,
  type SorbetRadiusMode,
} from '../../ui';
import type { AppearancePreferences, ThemeModePreference } from './types';

export interface AppearanceScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  preferences: AppearancePreferences;
  isDefault?: boolean;
  onChangeThemeMode: (mode: ThemeModePreference) => void;
  onToggleSorbet: (enabled: boolean) => void;
  onChangePreset: (preset: SorbetPreset) => void;
  onChangeRadius: (radius: SorbetRadiusMode) => void;
  onChangeDensity: (density: SorbetDensity) => void;
  onReset: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const PRESET_ORDER: readonly SorbetPreset[] = [
  'sorbet',
  'matcha',
  'blueberry',
  'mango',
  'lavender',
  'lagoon',
  'rose',
  'graphite',
  'midnight',
  'high-contrast',
];

function presetLabel(preset: SorbetPreset, locale: Locale): string {
  const m = getMessages(locale);
  switch (preset) {
    case 'sorbet':
      return m.appearanceSorbetPresetSorbet;
    case 'matcha':
      return m.appearanceSorbetPresetMatcha;
    case 'blueberry':
      return m.appearanceSorbetPresetBlueberry;
    case 'mango':
      return m.appearanceSorbetPresetMango;
    case 'lavender':
      return m.appearanceSorbetPresetLavender;
    case 'lagoon':
      return m.appearanceSorbetPresetLagoon;
    case 'rose':
      return m.appearanceSorbetPresetRose;
    case 'graphite':
      return m.appearanceSorbetPresetGraphite;
    case 'midnight':
      return m.appearanceSorbetPresetMidnight;
    case 'high-contrast':
      return m.appearanceSorbetPresetHighContrast;
  }
}

export function AppearanceScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  preferences,
  isDefault = false,
  onChangeThemeMode,
  onToggleSorbet,
  onChangePreset,
  onChangeRadius,
  onChangeDensity,
  onReset,
  onBack,
  onRetry,
  errorDescription,
}: AppearanceScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Screen
      title={m.settingsAppearanceThemeTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsAppearanceThemeTitle,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          <Section title={m.appearanceModeTitle} grouped={false}>
            <Tabs<ThemeModePreference>
              testID="appearance-mode-tabs"
              value={preferences.themeMode}
              onChange={onChangeThemeMode}
              items={[
                { key: 'system', label: m.settingsThemeSystem },
                { key: 'light', label: m.settingsThemeLight },
                { key: 'dark', label: m.settingsThemeDark },
              ]}
            />
          </Section>

          <Section title={m.appearanceExperimentalTitle}>
            <View style={{ paddingHorizontal: theme.space['4'] }}>
              <Switch
                testID="appearance-sorbet-switch"
                label={m.appearanceSorbetToggle}
                value={preferences.sorbetEnabled}
                onValueChange={onToggleSorbet}
              />
            </View>
          </Section>

          {preferences.sorbetEnabled ? (
            <>
              <Section title={m.appearanceSorbetPaletteTitle} grouped={false}>
                <View style={[styles.grid, { gap: theme.space['2'] }]}>
                  {PRESET_ORDER.map((preset) => {
                    const selected = preferences.preset === preset;
                    const preview = createTheme({ mode: theme.mode, preset });
                    const label = presetLabel(preset, locale);
                    return (
                      <Pressable
                        key={preset}
                        testID={`preset-${preset}`}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        accessibilityState={{ selected }}
                        onPress={() => onChangePreset(preset)}
                        style={[
                          styles.swatchCard,
                          {
                            minHeight: theme.mobile.touchTarget,
                            padding: theme.space['3'],
                            borderRadius: theme.radius.md,
                            backgroundColor: preview.colors.surface,
                            borderColor: selected
                              ? theme.colors.ring
                              : theme.colors.border,
                            borderWidth: selected ? theme.focus.width : 1,
                            gap: theme.space['2'],
                          },
                        ]}
                      >
                        <View style={styles.dots} accessible={false}>
                          <View
                            style={[
                              styles.dot,
                              { backgroundColor: preview.colors.primary },
                            ]}
                          />
                          <View
                            style={[
                              styles.dot,
                              { backgroundColor: preview.colors.accent },
                            ]}
                          />
                        </View>
                        <Text variant="ui-sm" numberOfLines={1}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </Section>

              <Section title={m.appearanceCornersTitle} grouped={false}>
                <Tabs<SorbetRadiusMode>
                  testID="appearance-radius-tabs"
                  value={preferences.radius}
                  onChange={onChangeRadius}
                  items={[
                    { key: 'soft', label: m.appearanceSorbetRadiusSoft },
                    { key: 'sharp', label: m.appearanceSorbetRadiusSharp },
                    { key: 'round', label: m.appearanceSorbetRadiusRound },
                  ]}
                />
              </Section>
            </>
          ) : null}

          <Section title={m.appearanceDensityTitle} grouped={false}>
            <Tabs<SorbetDensity>
              testID="appearance-density-tabs"
              value={preferences.density}
              onChange={onChangeDensity}
              items={[
                { key: 'compact', label: m.appearanceDensityCompact },
                { key: 'comfortable', label: m.appearanceDensityComfortable },
                { key: 'spacious', label: m.appearanceDensitySpacious },
              ]}
            />
          </Section>

          <Button
            testID="appearance-reset"
            label={m.appearanceReset}
            variant="outline"
            disabled={isDefault}
            onPress={onReset}
            fullWidth
          />
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  swatchCard: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  dots: {
    flexDirection: 'row',
    gap: 4,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
});
