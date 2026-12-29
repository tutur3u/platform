import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  EmptyState,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { buildDefaultSettingsGroups } from './defaultGroups';
import type {
  SettingsDestination,
  SettingsGroup,
  SettingsSectionRow,
} from './types';

export interface SettingsScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  workspaceName?: string | null;
  languageLabel?: string;
  appearanceIsNew?: boolean;
  groups?: readonly SettingsGroup[];
  onSelectDestination: (destination: SettingsDestination) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function SettingsScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  searchQuery,
  onSearchQueryChange,
  workspaceName,
  languageLabel,
  appearanceIsNew = false,
  groups,
  onSelectDestination,
  onBack,
  onRetry,
  errorDescription,
}: SettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceGroups = useMemo(
    () =>
      groups ??
      buildDefaultSettingsGroups(
        locale,
        workspaceName,
        languageLabel,
        appearanceIsNew
      ),
    [groups, locale, workspaceName, languageLabel, appearanceIsNew]
  );

  const normalizedQuery = normalizeSearchText(searchQuery);
  const sections = useMemo(() => {
    return sourceGroups
      .map((group) => ({
        id: group.id,
        title: group.title,
        data: normalizedQuery
          ? group.rows.filter((row) =>
              matchesSearchQuery([row.title, row.description], searchQuery)
            )
          : group.rows,
      }))
      .filter((section) => section.data.length > 0);
  }, [sourceGroups, normalizedQuery, searchQuery]);

  return (
    <Screen title={m.settingsTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={sourceGroups.length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.commonNoSearchResults,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<
          SettingsSectionRow,
          { id: string; title: string; data: readonly SettingsSectionRow[] }
        >
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View style={{ marginBottom: theme.space['2'] }}>
              <SearchField
                testID="settings-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.settingsSearchPlaceholder}
                clearLabel={m.commonClearSearch}
              />
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="search-outline"
              title={m.commonNoSearchResults}
              actionLabel={normalizedQuery ? m.commonClearSearch : undefined}
              onAction={
                normalizedQuery ? () => onSearchQueryChange('') : undefined
              }
            />
          }
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['1'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => {
            const isFirst = index === 0;
            const isLast = index === section.data.length - 1;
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
                  testID={`settings-row-${item.id}`}
                  title={item.title}
                  subtitle={item.description}
                  value={item.value}
                  leadingIcon={item.icon}
                  trailing={
                    item.badge ? (
                      <Badge label={item.badge} tone="blue" />
                    ) : undefined
                  }
                  showChevron
                  divider={!isLast}
                  onPress={() => onSelectDestination(item.id)}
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
