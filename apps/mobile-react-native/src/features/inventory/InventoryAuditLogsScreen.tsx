import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  SearchField,
  Select,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { formatInventoryDateTime, formatInventoryNumber } from './formatters';
import type { InventoryAuditLogEntry } from './types';

export interface InventoryAuditLogsScreenProps {
  /** Required account and workspace scope key; clears search, filters, and closes detail sheet on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  entries: readonly InventoryAuditLogEntry[];
  totalCount: number;
  hasMore?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface AuditRowProps {
  entry: InventoryAuditLogEntry;
  locale: Locale;
  eventLabel: string;
  changesTemplate: string;
  onPress: (entry: InventoryAuditLogEntry) => void;
}

const AuditEntryRow = React.memo(function AuditEntryRow({
  entry,
  locale,
  eventLabel,
  changesTemplate,
  onPress,
}: AuditRowProps) {
  const theme = useTheme();
  const meta = [
    entry.actorDisplayName,
    formatInventoryDateTime(entry.occurredAt, locale),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Card
      testID={`inventory-audit-row-${entry.id}`}
      onPress={() => onPress(entry)}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={{ gap: theme.space['1.5'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="ui" numberOfLines={2} style={styles.flex}>
            {entry.summary}
          </Text>
          <Badge label={eventLabel} tone="blue" calm />
        </View>
        {meta.length > 0 ? (
          <Text variant="body-sm" tone="muted" numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {entry.changedFields.length > 0 ? (
          <Text variant="small" tone="muted">
            {formatMessage(
              changesTemplate,
              {
                count: formatInventoryNumber(
                  entry.changedFields.length,
                  locale
                ),
              },
              locale
            )}
          </Text>
        ) : null}
      </View>
    </Card>
  );
});

export function InventoryAuditLogsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  entries,
  totalCount,
  hasMore = false,
  loadingMore = false,
  refreshing = false,
  onRefresh,
  onLoadMore,
  onRetry,
  onBack,
}: InventoryAuditLogsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const [searchQuery, setSearchQuery] = useState('');
  const [eventKind, setEventKind] = useState<string>('');
  const [selected, setSelected] = useState<InventoryAuditLogEntry | null>(null);

  useEffect(() => {
    setSearchQuery('');
    setEventKind('');
    setSelected(null);
  }, [scopeKey]);

  useEffect(() => {
    if (isNoPermission) {
      setSelected(null);
    }
  }, [isNoPermission]);

  const labelForKind = useCallback(
    (kind: string): string => {
      switch (kind) {
        case 'created':
          return m.inventoryAuditEventCreated;
        case 'updated':
          return m.inventoryAuditEventUpdated;
        case 'deleted':
          return m.inventoryAuditEventDeleted;
        case 'archived':
          return m.inventoryAuditEventArchived;
        case 'reactivated':
          return m.inventoryAuditEventReactivated;
        case 'sale_created':
          return m.inventoryAuditEventSaleCreated;
        default:
          return kind;
      }
    },
    [
      m.inventoryAuditEventArchived,
      m.inventoryAuditEventCreated,
      m.inventoryAuditEventDeleted,
      m.inventoryAuditEventReactivated,
      m.inventoryAuditEventSaleCreated,
      m.inventoryAuditEventUpdated,
    ]
  );

  const kindOptions = useMemo<readonly SelectOption<string>[]>(() => {
    const uniqueKinds = Array.from(new Set(entries.map((e) => e.eventKind)));
    return [
      { value: '', label: m.inventoryRedesignAllEvents },
      ...uniqueKinds.map((kind) => ({
        value: kind,
        label: labelForKind(kind),
      })),
    ];
  }, [entries, labelForKind, m.inventoryRedesignAllEvents]);

  const visibleEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (eventKind && entry.eventKind !== eventKind) return false;
      if (!q) return true;
      const haystack = [
        entry.summary,
        entry.entityLabel,
        entry.actorDisplayName,
        ...entry.changedFields,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [entries, eventKind, searchQuery]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<InventoryAuditLogEntry>) => (
      <AuditEntryRow
        entry={item}
        locale={locale}
        eventLabel={labelForKind(item.eventKind)}
        changesTemplate={m.inventoryAuditChanges}
        onPress={setSelected}
      />
    ),
    [labelForKind, locale, m.inventoryAuditChanges]
  );

  return (
    <Screen title={m.inventoryAuditLabel} onBack={onBack} backLabel={m.navBack}>
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
            gap: theme.space['2'],
          }}
        >
          <SearchField
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={m.inventoryRedesignLoadedSearch}
            clearLabel={m.commonClearSearch}
            testID="inventory-audit-search"
          />
          <Select<string>
            key={scopeKey}
            value={eventKind}
            options={kindOptions}
            placeholder={m.inventoryRedesignAllEvents}
            closeLabel={m.commonClose}
            onChange={setEventKind}
            testID="inventory-audit-event-kind"
          />
          <View style={styles.rowBetween}>
            <Text variant="small" tone="muted">
              {formatMessage(
                m.inventoryRedesignRecentSample,
                { count: entries.length },
                locale
              )}
            </Text>
            <Badge
              label={`${m.inventoryAuditLabel}: ${formatInventoryNumber(totalCount, locale)}`}
              tone="neutral"
              calm
            />
          </View>
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && entries.length > 0}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="time-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryAuditLabel,
          emptyDescription: m.inventoryAuditEmpty,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          key={scopeKey}
          data={visibleEntries}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="time-outline"
              title={m.inventoryAuditLabel}
              description={m.inventoryAuditEmpty}
            />
          }
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <Button
                label={m.commonLoadMore}
                variant="outline"
                loading={loadingMore}
                onPress={onLoadMore}
                style={{ marginTop: theme.space['2'] }}
                testID="inventory-audit-load-more"
              />
            ) : null
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>

      <Sheet
        visible={selected !== null && !isNoPermission}
        onClose={() => setSelected(null)}
        title={selected?.summary ?? m.inventoryAuditLabel}
        closeLabel={m.commonClose}
        testID="inventory-audit-detail-sheet"
      >
        {selected ? (
          <View style={{ gap: theme.space['2'] }}>
            <ListRow
              title={m.inventoryAuditSubject}
              value={selected.entityLabel ?? '—'}
              divider
            />
            <ListRow
              title={m.inventoryAuditActorLabel}
              value={selected.actorDisplayName ?? '—'}
              divider
            />
            <ListRow
              title={m.inventoryAuditOccurredAt}
              value={formatInventoryDateTime(selected.occurredAt, locale)}
              divider
            />
            <Text variant="label" tone="muted">
              {m.inventoryAuditChangedFields}
            </Text>
            {selected.changedFields.length === 0 ? (
              <Text variant="body-sm" tone="muted">
                {m.inventoryAuditNoChanges}
              </Text>
            ) : (
              selected.changedFields.map((field) => (
                <Card key={field}>
                  <View style={{ gap: theme.space['1'] }}>
                    <Text variant="ui-sm">{field}</Text>
                    <Text variant="small" tone="muted">
                      {`${m.inventoryAuditBefore}: ${selected.before?.[field] ?? '—'}`}
                    </Text>
                    <Text variant="small">
                      {`${m.inventoryAuditAfter}: ${selected.after?.[field] ?? '—'}`}
                    </Text>
                  </View>
                </Card>
              ))
            )}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
