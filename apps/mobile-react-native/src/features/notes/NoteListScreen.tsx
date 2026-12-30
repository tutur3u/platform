import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import {
  Pressable,
  SectionList,
  StyleSheet,
  View,
  type SectionListData,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import type { NoteAgeBucket, NoteFolderTab, NoteSummary } from './types';

export interface NoteListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  activeTab: NoteFolderTab;
  onTabChange: (tab: NoteFolderTab) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  notes: readonly NoteSummary[];
  onSelectNote: (note: NoteSummary) => void;
  onCreateNote?: () => void;
  refreshing?: boolean;
  onRefresh?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface NoteSection {
  key: NoteAgeBucket;
  title: string;
  data: readonly NoteSummary[];
}

const BUCKET_ORDER: readonly NoteAgeBucket[] = [
  'today',
  'yesterday',
  'previous7Days',
  'previous30Days',
  'older',
];

export function NoteListScreen({
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  notes,
  onSelectNote,
  onCreateNote,
  refreshing = false,
  onRefresh,
  onRetry,
  onBack,
}: NoteListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const tabs: readonly TabItem<NoteFolderTab>[] = [
    { key: 'inbox', label: m.notesInbox },
    { key: 'archive', label: m.notesArchiveTab },
  ];

  const normalizedQuery = normalizeSearchText(searchQuery);

  const filtered = useMemo(() => {
    const byTab = notes.filter((n) =>
      activeTab === 'archive' ? n.archived : !n.archived
    );
    if (!normalizedQuery) return byTab;
    return byTab.filter((n) =>
      matchesSearchQuery([n.title, n.searchText ?? n.preview], searchQuery)
    );
  }, [activeTab, normalizedQuery, notes, searchQuery]);

  const sections = useMemo<SectionListData<NoteSummary, NoteSection>[]>(() => {
    const titles: Record<NoteAgeBucket, string> = {
      today: m.notesToday,
      yesterday: m.notesYesterday,
      previous7Days: m.notesPrevious7Days,
      previous30Days: m.notesPrevious30Days,
      older: m.notesOlder,
    };
    return BUCKET_ORDER.map((bucket) => ({
      key: bucket,
      title: titles[bucket],
      data: filtered.filter((n) => n.ageBucket === bucket),
    })).filter((section) => section.data.length > 0);
  }, [
    filtered,
    m.notesOlder,
    m.notesPrevious30Days,
    m.notesPrevious7Days,
    m.notesToday,
    m.notesYesterday,
  ]);

  const isEmpty = filtered.length === 0;

  const canStart =
    onCreateNote !== undefined && !normalizedQuery && activeTab === 'inbox';
  const emptyTitle = normalizedQuery
    ? m.commonNoSearchResults
    : activeTab === 'archive'
      ? m.notesArchiveEmpty
      : m.notesEmpty;

  return (
    <Screen
      title={m.notesTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onCreateNote ? (
          <IconButton
            icon="add"
            accessibilityLabel={m.notesNew}
            onPress={onCreateNote}
            testID="notes-create"
          />
        ) : null
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
          gap: theme.space['2'],
        }}
      >
        <Tabs
          items={tabs}
          value={activeTab}
          onChange={onTabChange}
          testID="notes-tabs"
        />
        <SearchField
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={m.notesSearch}
          clearLabel={m.commonClearSearch}
          testID="notes-search"
        />
      </View>

      <ScreenStateGate
        // Offline nobody knows whether there is nothing.
        status={status === 'ready' && isEmpty && offline ? 'empty' : status}
        offline={offline}
        hasSavedContent={notes.length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle,
          errorTitle: m.notesLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<NoteSummary, NoteSection>
          testID="notes-list"
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          refreshing={refreshing}
          onRefresh={onRefresh}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1,
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
          ListEmptyComponent={
            // After a failed load nobody knows whether there is nothing.
            (errorBanner || offline) && !normalizedQuery ? null : (
              <EmptyState
                icon="document-text-outline"
                tone="blue"
                title={emptyTitle}
                actionLabel={canStart ? m.notesNew : undefined}
                onAction={canStart ? onCreateNote : undefined}
                style={styles.empty}
              />
            )
          }
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['2'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item }) => {
            const displayTitle = item.locked
              ? m.notesLocked
              : item.title.trim() || m.notesUntitled;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  item.locked || !item.title.trim()
                    ? `${displayTitle}, ${item.updatedLabel}`
                    : displayTitle
                }
                onPress={() => onSelectNote(item)}
                style={({ pressed }) => [
                  styles.card,
                  {
                    minHeight: theme.mobile.touchTarget,
                    backgroundColor: pressed
                      ? theme.colors.hover
                      : theme.colors.surface,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radius.lg,
                    padding: theme.space['3'],
                    marginBottom: theme.space['2'],
                    gap: theme.space['1'],
                  },
                ]}
              >
                <View style={styles.rowHeader}>
                  {item.locked ? (
                    <Ionicons
                      name="lock-closed-outline"
                      size={16}
                      color={theme.colors.mutedForeground}
                    />
                  ) : null}
                  <Text variant="ui" style={styles.flex} numberOfLines={1}>
                    {displayTitle}
                  </Text>
                  <Text variant="small" tone="muted">
                    {item.updatedLabel}
                  </Text>
                </View>
                {item.preview.trim().length > 0 ? (
                  <Text variant="body" tone="muted" numberOfLines={2}>
                    {item.preview}
                  </Text>
                ) : null}
              </Pressable>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  empty: {
    flex: 1,
    justifyContent: 'center',
  },
  card: {
    borderWidth: 1,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
