import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  EmptyState,
  ListRow,
  SearchField,
  Section,
  Select,
  Tabs,
  useTheme,
  type BadgeTone,
  type SelectOption,
  type TabItem,
} from '../../ui';
import type {
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsEntryStatus,
  CmsStatusFilter,
} from './types';

function statusBadge(
  status: CmsEntryStatus,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'published':
      return { label: m.cmsStatusPublished, tone: 'green' };
    case 'scheduled':
      return { label: m.cmsStatusScheduled, tone: 'blue' };
    case 'archived':
      return { label: m.cmsStatusArchived, tone: 'neutral' };
    default:
      return { label: m.cmsStatusDraft, tone: 'orange' };
  }
}

export interface CmsLibraryViewProps {
  locale: Locale;
  searchQuery: string;
  statusFilter: CmsStatusFilter;
  effectiveCollectionId: string;
  collectionsCount: number;
  entriesCount: number;
  filteredCollections: readonly CmsCollectionRecord[];
  filteredEntries: readonly CmsEntryRecord[];
  statusTabs: readonly TabItem<CmsStatusFilter>[];
  collectionOptions: readonly SelectOption<string>[];
  canManage: boolean;
  onSearchChange: (q: string) => void;
  onStatusFilterChange: (next: CmsStatusFilter) => void;
  onCollectionFilterChange: (next: string) => void;
  onCreateCollection?: () => void;
  onEditCollection?: (collection: CmsCollectionRecord) => void;
  onEditEntry?: (entry: CmsEntryRecord) => void;
}

export function CmsLibraryView({
  locale,
  searchQuery,
  statusFilter,
  effectiveCollectionId,
  collectionsCount,
  entriesCount,
  filteredCollections,
  filteredEntries,
  statusTabs,
  collectionOptions,
  canManage,
  onSearchChange,
  onStatusFilterChange,
  onCollectionFilterChange,
  onCreateCollection,
  onEditCollection,
  onEditEntry,
}: CmsLibraryViewProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      <SearchField
        testID="cms-search"
        value={searchQuery}
        onChangeText={onSearchChange}
        placeholder={m.cmsSearchHint}
        clearLabel={m.commonClearSearch}
      />

      <Section title={m.cmsCollections} grouped>
        {filteredCollections.length === 0 ? (
          <EmptyState
            icon="folder-outline"
            title={
              collectionsCount === 0 ? m.cmsNoCollections : m.cmsNoEntriesMatch
            }
            description={
              collectionsCount === 0
                ? m.cmsNoCollectionsMessage
                : m.cmsNoEntriesMatchMessage
            }
            actionLabel={
              collectionsCount === 0 && canManage && onCreateCollection
                ? m.cmsNewCollection
                : undefined
            }
            onAction={
              collectionsCount === 0 && canManage && onCreateCollection
                ? onCreateCollection
                : undefined
            }
          />
        ) : (
          filteredCollections.map((col, idx) => (
            <ListRow
              key={col.id}
              testID={`cms-collection-${col.id}`}
              title={col.title}
              subtitle={col.slug}
              value={formatMessage(
                m.cmsEntryCount,
                { count: col.entryCount },
                locale
              )}
              trailing={
                col.syncPending || !col.enabled ? (
                  <View style={[styles.row, { gap: theme.space['1'] }]}>
                    {col.syncPending ? (
                      <Badge label={m.offlineEditQueued} tone="orange" />
                    ) : null}
                    {!col.enabled ? (
                      <Badge label={m.cmsCollectionDisabled} tone="neutral" />
                    ) : null}
                  </View>
                ) : undefined
              }
              showChevron={Boolean(onEditCollection)}
              divider={idx < filteredCollections.length - 1}
              onPress={
                onEditCollection ? () => onEditCollection(col) : undefined
              }
            />
          ))
        )}
      </Section>

      <Tabs<CmsStatusFilter>
        testID="cms-status-tabs"
        scrollable
        value={statusFilter}
        onChange={onStatusFilterChange}
        items={statusTabs}
      />

      {collectionsCount > 0 ? (
        <Select<string>
          testID="cms-collection-filter"
          label={m.cmsFilterByCollection}
          placeholder={m.cmsAllCollections}
          closeLabel={m.commonClose}
          value={effectiveCollectionId}
          options={collectionOptions}
          onChange={onCollectionFilterChange}
        />
      ) : null}

      <Section title={m.cmsEntries} grouped>
        {filteredEntries.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title={entriesCount === 0 ? m.cmsNoEntries : m.cmsNoEntriesMatch}
            description={
              entriesCount === 0 ? undefined : m.cmsNoEntriesMatchMessage
            }
          />
        ) : (
          filteredEntries.map((entry, idx) => {
            const badge = statusBadge(entry.status, m);
            return (
              <ListRow
                key={entry.id}
                testID={`cms-entry-${entry.id}`}
                title={entry.title}
                subtitle={entry.slug}
                trailing={
                  <View style={[styles.row, { gap: theme.space['1'] }]}>
                    {entry.syncPending ? (
                      <Badge label={m.offlineEditQueued} tone="orange" />
                    ) : null}
                    <Badge label={badge.label} tone={badge.tone} />
                  </View>
                }
                showChevron={Boolean(onEditEntry)}
                divider={idx < filteredEntries.length - 1}
                onPress={onEditEntry ? () => onEditEntry(entry) : undefined}
              />
            );
          })
        )}
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
