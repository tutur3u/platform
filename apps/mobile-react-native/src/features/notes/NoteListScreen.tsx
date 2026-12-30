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
  locale?: Locale;
  activeTab: NoteFolderTab;
  onTabChange: (tab: NoteFolderTab) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  notes: readonly NoteSummary[];
  onSelectNote: (note: NoteSummary) => void;
  onCreateNote?: () => void;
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
  locale = 'en',
  activeTab,
  onTabChange,
  searchQuery,
  onSearchChange,
  notes,
  onSelectNote,
  onCreateNote,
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
      matchesSearchQuery([n.title, n.preview], searchQuery)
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

  const effectiveStatus: ScreenStatus =
    status === 'ready' && filtered.length === 0 ? 'empty' : status;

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
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={notes.length > 0}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        onEmptyAction={
          !normalizedQuery && activeTab === 'inbox' ? onCreateNote : undefined
        }
        labels={{
          loading: m.commonLoading,
          emptyTitle,
          emptyActionLabel:
            !normalizedQuery && activeTab === 'inbox' ? m.notesNew : undefined,
          errorTitle: m.notesLoadError,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<NoteSummary, NoteSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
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
            const displayTitle = item.title.trim() || m.notesUntitled;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={displayTitle}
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
