import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { syncBadgeFor } from './documentContent';
import type {
  DocumentDateGroup,
  DocumentOwnershipFilter,
  DocumentSort,
  DocumentSummaryItem,
  DocumentVisibilityFilter,
} from './types';

export interface DocumentListScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  documents: readonly DocumentSummaryItem[];
  isPersonalWorkspace?: boolean;
  ownershipFilter: DocumentOwnershipFilter;
  visibilityFilter: DocumentVisibilityFilter;
  sort: DocumentSort;
  searchQuery: string;
  canManage?: boolean;
  hasMore?: boolean;
  onSearchChange: (query: string) => void;
  onOwnershipChange: (filter: DocumentOwnershipFilter) => void;
  onVisibilityChange: (filter: DocumentVisibilityFilter) => void;
  onSortChange: (sort: DocumentSort) => void;
  onOpenDocument: (doc: DocumentSummaryItem) => void;
  onCreateDocument?: () => void;
  onLoadMore?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface DocumentSection {
  key: string;
  title: string | null;
  data: readonly DocumentSummaryItem[];
}

const GROUP_ORDER: readonly DocumentDateGroup[] = [
  'today',
  'yesterday',
  'week',
  'earlier',
];

function titleSortKey(doc: DocumentSummaryItem): string {
  if (doc.isUntitled) return '';
  if (doc.rawName !== undefined)
    return (doc.rawName ?? '').trim().toLowerCase();
  return doc.displayTitle.trim().toLowerCase();
}

export function DocumentListScreen({
  scopeKey: _scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  documents,
  isPersonalWorkspace = false,
  ownershipFilter,
  visibilityFilter,
  sort,
  searchQuery,
  canManage = true,
  hasMore = false,
  onSearchChange,
  onOwnershipChange,
  onVisibilityChange,
  onSortChange,
  onOpenDocument,
  onCreateDocument,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: DocumentListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const canCreate = !isNoPermission && canManage && Boolean(onCreateDocument);

  const ownershipTabs = useMemo<
    readonly TabItem<DocumentOwnershipFilter>[]
  >(() => {
    if (isPersonalWorkspace) {
      return [
        { key: 'all', label: m.documentsFilterAll },
        { key: 'meetings', label: m.documentsFilterMeetings },
      ];
    }
    return [
      { key: 'all', label: m.documentsFilterAll },
      { key: 'mine', label: m.documentsFilterMine },
      { key: 'shared', label: m.documentsFilterShared },
      { key: 'meetings', label: m.documentsFilterMeetings },
    ];
  }, [isPersonalWorkspace, m]);

  const effectiveOwnership: DocumentOwnershipFilter =
    isPersonalWorkspace &&
    (ownershipFilter === 'mine' || ownershipFilter === 'shared')
      ? 'all'
      : ownershipFilter;

  const visibilityTabs = useMemo<readonly TabItem<DocumentVisibilityFilter>[]>(
    () => [
      { key: 'all', label: m.documentsFilterAll },
      { key: 'private', label: m.documentsFilterPrivate },
      { key: 'public', label: m.documentsFilterPublic },
    ],
    [m]
  );

  const sortOptions = useMemo(
    () => [
      { value: 'edited' as const, label: m.documentsSortEdited },
      { value: 'title' as const, label: m.documentsSortTitle },
    ],
    [m]
  );

  const sections = useMemo<readonly DocumentSection[]>(() => {
    if (documents.length === 0) return [];
    if (sort === 'title') {
      const sorted = [...documents].sort((a, b) => {
        const keyA = titleSortKey(a);
        const keyB = titleSortKey(b);
        if (keyA < keyB) return -1;
        if (keyA > keyB) return 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
      return [{ key: 'flat', title: null, data: sorted }];
    }

    const groupTitles: Record<DocumentDateGroup, string> = {
      today: m.officeGroupToday,
      yesterday: m.officeGroupYesterday,
      week: m.officeGroupWeek,
      earlier: m.officeGroupEarlier,
    };

    const grouped: DocumentSection[] = [];
    for (const group of GROUP_ORDER) {
      const items = documents.filter((doc) => doc.dateGroup === group);
      if (items.length > 0) {
        grouped.push({ key: group, title: groupTitles[group], data: items });
      }
    }
    return grouped;
  }, [documents, sort, m]);

  const isFiltered =
    searchQuery.trim().length > 0 ||
    effectiveOwnership !== 'all' ||
    visibilityFilter !== 'all';

  const emptyTitle =
    effectiveOwnership === 'mine'
      ? m.documentsEmptyMine
      : effectiveOwnership === 'shared'
        ? m.documentsEmptyShared
        : effectiveOwnership === 'meetings'
          ? m.documentsEmptyMeetings
          : m.documentsTitle;

  const emptyDescription = isFiltered
    ? m.documentsEmptyFiltered
    : m.documentsEmptyDescription;

  return (
    <Screen
      title={m.documentsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreate && onCreateDocument ? (
          <IconButton
            testID="documents-create"
            icon="add"
            variant="primary"
            accessibilityLabel={m.documentsNewDocument}
            onPress={onCreateDocument}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={documents.length > 0}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateDocument : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle,
          emptyDescription,
          emptyActionLabel: canCreate ? m.documentsNewDocument : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<DocumentSummaryItem, DocumentSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['3'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="documents-search"
                value={searchQuery}
                onChangeText={onSearchChange}
                placeholder={m.documentsSearchHint}
                clearLabel={m.commonClearSearch}
              />

              <Tabs<DocumentOwnershipFilter>
                testID="documents-ownership-tabs"
                scrollable
                value={effectiveOwnership}
                onChange={onOwnershipChange}
                items={ownershipTabs}
              />

              <View style={[styles.filterRow, { gap: theme.space['2'] }]}>
                <View style={styles.flex}>
                  <Tabs<DocumentVisibilityFilter>
                    testID="documents-visibility-tabs"
                    value={visibilityFilter}
                    onChange={onVisibilityChange}
                    items={visibilityTabs}
                  />
                </View>
                <View style={styles.sortBox}>
                  <Select<DocumentSort>
                    testID="documents-sort-select"
                    value={sort}
                    options={sortOptions}
                    onChange={onSortChange}
                    placeholder={m.documentsSort}
                    accessibilityLabel={m.documentsSort}
                    closeLabel={m.commonClose}
                  />
                </View>
              </View>
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="document-text-outline"
              title={emptyTitle}
              description={emptyDescription}
              actionLabel={canCreate ? m.documentsNewDocument : undefined}
              onAction={canCreate ? onCreateDocument : undefined}
            />
          }
          renderSectionHeader={({ section }) =>
            section.title ? (
              <View
                testID={`documents-group-${section.key}`}
                style={{
                  paddingTop: theme.space['2'],
                  paddingBottom: theme.space['1'],
                }}
              >
                <Text variant="label" tone="muted">
                  {section.title}
                </Text>
              </View>
            ) : null
          }
          renderItem={({ item, index, section }) => {
            const syncBadge = syncBadgeFor(item.syncState, m);
            const visibilityLabel = item.isPublic
              ? m.documentsFilterPublic
              : m.documentsFilterPrivate;
            return (
              <ListRow
                testID={`document-row-${item.id}`}
                title={item.displayTitle}
                subtitle={`${item.ownerLabel} · ${item.editedAtLabel}`}
                leadingIcon="document-text-outline"
                leadingTone={item.isPublic ? 'teal' : 'blue'}
                showChevron
                divider={index < section.data.length - 1}
                trailing={
                  <View style={[styles.badges, { gap: theme.space['1'] }]}>
                    {syncBadge ? (
                      <Badge label={syncBadge.label} tone={syncBadge.tone} />
                    ) : null}
                    <Badge
                      label={visibilityLabel}
                      tone={item.isPublic ? 'teal' : 'neutral'}
                    />
                  </View>
                }
                accessibilityLabel={[
                  item.displayTitle,
                  item.ownerLabel,
                  item.editedAtLabel,
                  visibilityLabel,
                  syncBadge?.label,
                ]
                  .filter(Boolean)
                  .join(', ')}
                onPress={() => onOpenDocument(item)}
              />
            );
          }}
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <View style={{ marginTop: theme.space['3'] }}>
                <Button
                  testID="documents-load-more"
                  label={m.commonLoadMore}
                  variant="outline"
                  onPress={onLoadMore}
                  fullWidth
                />
              </View>
            ) : null
          }
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  filterRow: { flexDirection: 'row', alignItems: 'center' },
  sortBox: { width: 136 },
  badges: { flexDirection: 'row', alignItems: 'center' },
});
