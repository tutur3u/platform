import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  EmptyState,
  IconButton,
  ListRow,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  Section,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  type TabItem,
} from '../../ui';
import { CmsLibraryView } from './CmsLibraryView';
import type {
  CmsAttentionItem,
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsPipelineSummary,
  CmsStatusFilter,
} from './types';

export type CmsSectionTab = 'overview' | 'library';

export interface CmsListScreenProps {
  /** Account + workspace key; changing it clears search, tab, and filters. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  cmsEnabled?: boolean;
  summary: CmsPipelineSummary | null;
  collections: readonly CmsCollectionRecord[];
  entries: readonly CmsEntryRecord[];
  canManage?: boolean;
  onOpenApps?: () => void;
  onCreateCollection?: () => void;
  onEditCollection?: (collection: CmsCollectionRecord) => void;
  onCreateEntry?: () => void;
  onEditEntry?: (entry: CmsEntryRecord) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const ALL_COLLECTIONS_VALUE = '__all__';

export function CmsListScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  cmsEnabled = true,
  summary,
  collections,
  entries,
  canManage = true,
  onOpenApps,
  onCreateCollection,
  onEditCollection,
  onCreateEntry,
  onEditEntry,
  onBack,
  onRetry,
  errorDescription,
}: CmsListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [section, setSection] = useState<CmsSectionTab>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<CmsStatusFilter>('all');
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>(
    ALL_COLLECTIONS_VALUE
  );

  useEffect(() => {
    setSection('library');
    setSearchQuery('');
    setStatusFilter('all');
    setSelectedCollectionId(ALL_COLLECTIONS_VALUE);
  }, [scopeKey]);

  const effectiveCollectionId = useMemo(() => {
    if (selectedCollectionId === ALL_COLLECTIONS_VALUE) {
      return ALL_COLLECTIONS_VALUE;
    }
    if (collections.length === 0) return selectedCollectionId;
    return collections.some((c) => c.id === selectedCollectionId)
      ? selectedCollectionId
      : ALL_COLLECTIONS_VALUE;
  }, [collections, selectedCollectionId]);

  const sectionTabs = useMemo(
    () => [
      { key: 'overview' as const, label: m.cmsOverview },
      { key: 'library' as const, label: m.cmsLibrary },
    ],
    [m]
  );

  const collectionOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: ALL_COLLECTIONS_VALUE, label: m.cmsAllCollections },
      ...collections.map((c) => ({ value: c.id, label: c.title })),
    ],
    [collections, m.cmsAllCollections]
  );

  const filteredCollections = useMemo(() => {
    if (searchQuery.trim().length === 0) return collections;
    return collections.filter((c) =>
      matchesSearchQuery(
        `${c.title} ${c.slug} ${c.description ?? ''}`,
        searchQuery
      )
    );
  }, [collections, searchQuery]);

  const searchedEntries = useMemo(() => {
    return entries.filter((entry) => {
      if (
        effectiveCollectionId !== ALL_COLLECTIONS_VALUE &&
        entry.collectionId !== effectiveCollectionId
      ) {
        return false;
      }
      if (searchQuery.trim().length === 0) return true;
      return matchesSearchQuery(
        `${entry.title} ${entry.slug} ${entry.summary ?? ''} ${entry.collectionTitle ?? ''}`,
        searchQuery
      );
    });
  }, [entries, effectiveCollectionId, searchQuery]);

  const statusTabs = useMemo<readonly TabItem<CmsStatusFilter>[]>(() => {
    let draftCount = 0;
    let scheduledCount = 0;
    let publishedCount = 0;
    let archivedCount = 0;
    for (const entry of searchedEntries) {
      if (entry.status === 'draft') draftCount += 1;
      else if (entry.status === 'scheduled') scheduledCount += 1;
      else if (entry.status === 'published') publishedCount += 1;
      else if (entry.status === 'archived') archivedCount += 1;
    }
    return [
      { key: 'all', label: m.commonAll, count: searchedEntries.length },
      { key: 'draft', label: m.cmsStatusDraft, count: draftCount },
      { key: 'scheduled', label: m.cmsStatusScheduled, count: scheduledCount },
      { key: 'published', label: m.cmsStatusPublished, count: publishedCount },
      { key: 'archived', label: m.cmsStatusArchived, count: archivedCount },
    ];
  }, [m, searchedEntries]);

  const filteredEntries = useMemo(() => {
    if (statusFilter === 'all') return searchedEntries;
    return searchedEntries.filter((entry) => entry.status === statusFilter);
  }, [searchedEntries, statusFilter]);

  const entriesById = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries]
  );

  const hasSavedContent =
    summary !== null || collections.length > 0 || entries.length > 0;
  const allowActions = status !== 'no-permission' && cmsEnabled && canManage;
  const canCreateEntryAction =
    allowActions && collections.length > 0 && Boolean(onCreateEntry);

  const renderQueue = (
    testID: string,
    title: string,
    items: readonly CmsAttentionItem[] | undefined
  ) => {
    if (!items) return null;
    return (
      <Section title={title} grouped>
        {items.length === 0 ? (
          <EmptyState
            testID={`${testID}-empty`}
            icon="checkmark-circle-outline"
            tone="green"
            title={m.cmsQueueEmpty}
          />
        ) : (
          items.slice(0, 4).map((item, idx) => {
            const matchedEntry = entriesById.get(item.entryId);
            const canOpen = Boolean(matchedEntry && onEditEntry);
            return (
              <ListRow
                key={`${testID}-${item.entryId}`}
                testID={`${testID}-item-${item.entryId}`}
                title={item.title}
                subtitle={item.detail || item.collectionTitle}
                value={item.collectionTitle}
                showChevron={canOpen}
                divider={idx < Math.min(items.length, 4) - 1}
                onPress={
                  canOpen && matchedEntry && onEditEntry
                    ? () => onEditEntry(matchedEntry)
                    : undefined
                }
              />
            );
          })
        )}
      </Section>
    );
  };

  return (
    <Screen
      title={m.cmsTitleApp}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        allowActions ? (
          <View style={[styles.row, { gap: theme.space['1'] }]}>
            {onCreateCollection ? (
              <IconButton
                testID="cms-new-collection"
                icon="folder-open-outline"
                variant="surface"
                accessibilityLabel={m.cmsNewCollection}
                onPress={onCreateCollection}
              />
            ) : null}
            {canCreateEntryAction && onCreateEntry ? (
              <IconButton
                testID="cms-new-entry"
                icon="add"
                variant="primary"
                accessibilityLabel={m.cmsNewEntry}
                onPress={onCreateEntry}
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="newspaper-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.cmsNoCollections,
          emptyDescription: m.cmsNoCollectionsMessage,
          errorTitle: m.cmsLoadFailed,
          errorDescription: errorDescription ?? m.cmsRefreshFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.cmsNoAccess,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!cmsEnabled ? (
          <View style={styles.center}>
            <EmptyState
              icon="newspaper-outline"
              title={m.cmsNotEnabledTitle}
              description={m.cmsNotEnabledMessage}
              actionLabel={onOpenApps ? m.cmsNotEnabledAction : undefined}
              onAction={onOpenApps}
            />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['3'],
            }}
          >
            <Tabs<CmsSectionTab>
              testID="cms-section-tabs"
              value={section}
              onChange={setSection}
              items={sectionTabs}
            />

            {section === 'overview' ? (
              summary ? (
                <>
                  <Card testID="cms-overview-hero">
                    <View style={{ gap: theme.space['3'] }}>
                      <View style={{ gap: theme.space['1.5'] }}>
                        <Text variant="label" tone="muted">
                          {m.cmsPipelineEyebrow}
                        </Text>
                        <Text variant="title" testID="cms-overview-headline">
                          {formatMessage(
                            m.cmsPublishedOfTotal,
                            {
                              published: summary.publishedCount,
                              total: summary.totalEntriesCount,
                            },
                            locale
                          )}
                        </Text>
                        <Text variant="small" tone="muted">
                          {formatMessage(
                            m.cmsPipelineSupporting,
                            {
                              drafts: summary.draftsCount,
                              scheduled: summary.scheduledCount,
                            },
                            locale
                          )}
                        </Text>
                      </View>

                      <View
                        testID="cms-overview-facts"
                        style={[styles.factsRow, { gap: theme.space['2'] }]}
                      >
                        <View style={styles.factItem}>
                          <Text variant="heading">
                            {String(summary.collectionsCount)}
                          </Text>
                          <Text variant="small" tone="muted">
                            {m.cmsCollections}
                          </Text>
                        </View>
                        <View style={styles.factItem}>
                          <Text variant="heading">
                            {String(summary.totalEntriesCount)}
                          </Text>
                          <Text variant="small" tone="muted">
                            {m.cmsEntries}
                          </Text>
                        </View>
                        <View style={styles.factItem}>
                          <Text variant="heading">
                            {String(summary.archivedCount)}
                          </Text>
                          <Text variant="small" tone="muted">
                            {m.cmsStatusArchived}
                          </Text>
                        </View>
                      </View>

                      {allowActions &&
                      (canCreateEntryAction || onCreateCollection) ? (
                        <View style={{ gap: theme.space['2'] }}>
                          {canCreateEntryAction && onCreateEntry ? (
                            <Button
                              testID="cms-overview-new-entry"
                              label={m.cmsNewEntry}
                              variant="primary"
                              onPress={onCreateEntry}
                              fullWidth
                            />
                          ) : null}
                          {onCreateCollection ? (
                            <Button
                              testID="cms-overview-new-collection"
                              label={m.cmsNewCollection}
                              variant="outline"
                              onPress={onCreateCollection}
                              fullWidth
                            />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </Card>

                  {renderQueue(
                    'cms-queue-attention',
                    m.cmsNeedsAttention,
                    summary.draftsMissingMedia
                  )}
                  {renderQueue(
                    'cms-queue-scheduled',
                    m.cmsScheduledSoon,
                    summary.scheduledSoon
                  )}
                  {renderQueue(
                    'cms-queue-archived',
                    m.cmsArchivedBacklog,
                    summary.archivedBacklog
                  )}

                  {summary.collections && summary.collections.length > 0 ? (
                    <Section title={m.cmsCollectionsProgress} grouped>
                      {summary.collections.slice(0, 6).map((row, idx, arr) => (
                        <ListRow
                          key={row.id}
                          testID={`cms-progress-${row.id}`}
                          title={row.title}
                          value={formatMessage(
                            m.cmsPublishedOfTotal,
                            {
                              published: row.publishedEntries,
                              total: row.totalEntries,
                            },
                            locale
                          )}
                          divider={idx < arr.length - 1}
                        />
                      ))}
                    </Section>
                  ) : null}
                </>
              ) : (
                <EmptyState
                  testID="cms-overview-empty"
                  icon="newspaper-outline"
                  title={m.cmsNoAccess}
                />
              )
            ) : null}

            {section === 'library' ? (
              <CmsLibraryView
                locale={locale}
                searchQuery={searchQuery}
                statusFilter={statusFilter}
                effectiveCollectionId={effectiveCollectionId}
                collectionsCount={collections.length}
                entriesCount={entries.length}
                filteredCollections={filteredCollections}
                filteredEntries={filteredEntries}
                statusTabs={statusTabs}
                collectionOptions={collectionOptions}
                canManage={allowActions}
                onSearchChange={setSearchQuery}
                onStatusFilterChange={setStatusFilter}
                onCollectionFilterChange={setSelectedCollectionId}
                onCreateCollection={onCreateCollection}
                onEditCollection={onEditCollection}
                onEditEntry={onEditEntry}
              />
            ) : null}
          </ScrollView>
        )}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  factsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  factItem: { flex: 1, gap: 2 },
});
