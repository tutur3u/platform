import React from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  ListRow,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import type { LanguagePreference } from './types';

export interface LanguageScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  selected: LanguagePreference;
  onSelect: (language: LanguagePreference) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface LanguageOption {
  value: LanguagePreference;
  label: string;
  description?: string;
  icon: IconName;
}

export function LanguageScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  selected,
  onSelect,
  onBack,
  onRetry,
  errorDescription,
}: LanguageScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const options: readonly LanguageOption[] = [
    {
      value: 'system',
      label: m.settingsLanguageSystem,
      description: m.settingsLanguageSystemDescription,
      icon: 'phone-portrait-outline',
    },
    {
      value: 'en',
      label: m.settingsLanguageEnglish,
      icon: 'language-outline',
    },
    {
      value: 'vi',
      label: m.settingsLanguageVietnamese,
      icon: 'language-outline',
    },
  ];

  return (
    <Screen title={m.settingsLanguage} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsLanguage,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          data={options}
          keyExtractor={(item) => item.value}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
          }}
          ListHeaderComponent={
            <View style={{ marginBottom: theme.space['3'] }}>
              <Text variant="body-sm" tone="muted">
                {m.settingsLanguageDescription}
              </Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const isSelected = item.value === selected;
            const isFirst = index === 0;
            const isLast = index === options.length - 1;
            return (
              <View
                style={[
                  styles.rowFrame,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    borderTopLeftRadius: isFirst ? theme.radius.lg : 0,
                    borderTopRightRadius: isFirst ? theme.radius.lg : 0,
                    borderBottomLeftRadius: isLast ? theme.radius.lg : 0,
                    borderBottomRightRadius: isLast ? theme.radius.lg : 0,
                    borderTopWidth: isFirst ? 1 : 0,
                    borderBottomWidth: isLast ? 1 : 0,
                  },
                ]}
              >
                <ListRow
                  testID={`language-option-${item.value}`}
                  title={item.label}
                  subtitle={item.description}
                  leadingIcon={item.icon}
                  selected={isSelected}
                  divider={!isLast}
                  trailing={
                    isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : undefined
                  }
                  onPress={() => onSelect(item.value)}
                />
              </View>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowFrame: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
});
