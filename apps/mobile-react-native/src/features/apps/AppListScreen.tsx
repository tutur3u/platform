import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  AppLogo,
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
  type IconName,
  type ScreenStatus,
  type SorbetHueName,
} from '../../ui';

export type AppCategoryId =
  | 'work'
  | 'communication'
  | 'learning'
  | 'money'
  | 'tools';

export interface AppModuleItem {
  id: string;
  name: string;
  description?: string;
  category: AppCategoryId;
  /** Shown while the app has no logo. */
  icon: IconName;
  tone?: SorbetHueName;
  pinned?: boolean;
  recent?: boolean;
  hidden?: boolean;
}

export interface AppListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  apps: readonly AppModuleItem[];
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  onSelectApp: (app: AppModuleItem) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface AppSectionRow {
  key: string;
  app: AppModuleItem;
}

interface AppSection {
  id: string;
  title: string;
  data: readonly AppSectionRow[];
}

const CATEGORY_ORDER: readonly AppCategoryId[] = [
  'work',
  'communication',
  'learning',
  'money',
  'tools',
];

function categoryTitle(category: AppCategoryId, locale: Locale): string {
  const m = getMessages(locale);
  switch (category) {
    case 'work':
      return m.appsCategoryWork;
    case 'communication':
      return m.appsCategoryCommunication;
    case 'learning':
      return m.appsCategoryLearning;
    case 'money':
      return m.appsCategoryMoney;
    case 'tools':
      return m.appsCategoryTools;
  }
}

export function AppListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  apps,
  searchQuery,
  onSearchQueryChange,
  onSelectApp,
  onBack,
  onRetry,
  errorDescription,
}: AppListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedQuery = normalizeSearchText(searchQuery);

  const sections = useMemo<readonly AppSection[]>(() => {
    const toRows = (
      sectionId: string,
      items: readonly AppModuleItem[]
    ): AppSectionRow[] =>
      items.map((app) => ({ key: `${sectionId}:${app.id}`, app }));

    if (normalizedQuery) {
      const matching = apps.filter((app) =>
        matchesSearchQuery([app.name, app.description], searchQuery)
      );
      const visibleMatches = matching.filter((a) => !a.hidden);
      const hiddenMatches = matching.filter((a) => a.hidden);

      const list: AppSection[] = [];
      if (visibleMatches.length > 0) {
        list.push({
          id: 'results',
          title: m.appsHubSearchResults,
          data: toRows('results', visibleMatches),
        });
      }
      if (hiddenMatches.length > 0) {
        list.push({
          id: 'hidden',
          title: m.appsHiddenSection,
          data: toRows('hidden', hiddenMatches),
        });
      }
      return list;
    }

    const visibleApps = apps.filter((a) => !a.hidden);
    const pinned = visibleApps.filter((a) => a.pinned);
    const recent = visibleApps.filter((a) => a.recent && !a.pinned);

    const list: AppSection[] = [];
    if (pinned.length > 0) {
      list.push({
        id: 'pinned',
        title: m.appsPinnedSection,
        data: toRows('pinned', pinned),
      });
    }
    if (recent.length > 0) {
      list.push({
        id: 'recent',
        title: m.appsRecentSection,
        data: toRows('recent', recent),
      });
    }
    for (const category of CATEGORY_ORDER) {
      const group = visibleApps.filter((a) => a.category === category);
      if (group.length > 0) {
        const id = `category-${category}`;
        list.push({
          id,
          title: categoryTitle(category, locale),
          data: toRows(id, group),
        });
      }
    }
    return list;
  }, [apps, normalizedQuery, searchQuery, locale, m]);

  return (
    <Screen title={m.navApps} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={apps.length > 0}
        errorBanner={errorBanner}
        emptyIcon="grid-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.appsHubEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<AppSectionRow, AppSection>
          sections={sections}
          keyExtractor={(row) => row.key}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            {
              // Only sections have space between them: their rows are joined.
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
            },
          ]}
          ListHeaderComponent={
            <View>
              <SearchField
                testID="apps-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.appsHubSearchHint}
                clearLabel={m.commonClearSearch}
              />
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon={normalizedQuery ? 'search-outline' : 'grid-outline'}
              title={normalizedQuery ? m.appsNoMatches : m.appsHubEmpty}
              actionLabel={normalizedQuery ? m.commonClearSearch : undefined}
              onAction={
                normalizedQuery ? () => onSearchQueryChange('') : undefined
              }
            />
          }
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['5'],
                paddingBottom: theme.space['2'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => {
            const { app } = item;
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
                  testID={`app-item-${section.id}-${app.id}`}
                  title={app.name}
                  subtitle={app.description}
                  leading={<AppLogo app={app.id} icon={app.icon} />}
                  trailing={
                    app.hidden ? (
                      <Badge label={m.appsHiddenSection} tone="gray" />
                    ) : undefined
                  }
                  showChevron
                  divider={!isLast}
                  onPress={() => onSelectApp(app)}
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
  content: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  rowFrame: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
});
