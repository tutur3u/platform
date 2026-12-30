import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Card,
  EmptyState,
  ErrorState,
  matchesSearchQuery,
  SearchField,
  Sheet,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatOfflineTimestamp,
  measurePayloadBytes,
  resolveStoredItemLabel,
} from './offlineStorageLogic';
import type { OfflineStoredItemRecord } from './partsTypes';

export interface OfflineStoredItemsSheetProps {
  /** Required account + workspace key; changing it clears search, expanded state, and closes stale views. */
  scopeKey: string;
  visible: boolean;
  namespace: string;
  /** Changing revision within the same scopeKey + namespace preserves the active search query. */
  revision: string;
  status: ScreenStatus;
  items: readonly OfflineStoredItemRecord[];
  locale?: Locale;
  onRetry?: () => void;
  onClose: () => void;
}

export function OfflineStoredItemsSheet({
  scopeKey,
  visible,
  namespace,
  revision,
  status,
  items,
  locale = 'en',
  onRetry,
  onClose,
}: OfflineStoredItemsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const prevScopeNamespaceRef = useRef(`${scopeKey}::${namespace}`);

  useEffect(() => {
    const nextKey = `${scopeKey}::${namespace}`;
    if (prevScopeNamespaceRef.current === nextKey) return;
    prevScopeNamespaceRef.current = nextKey;
    setQuery('');
    setExpandedIds(new Set());
  }, [scopeKey, namespace]);

  // Keep reference to revision so callers passing updated revisions trigger fresh memoization
  // while intentionally preserving the active search query within the same namespace.
  const indexedItems = useMemo(
    () =>
      items.map((record) => ({
        record,
        label: resolveStoredItemLabel(record),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, revision]
  );

  const filteredItems = useMemo(() => {
    if (!query.trim()) return indexedItems;
    return indexedItems.filter((item) =>
      matchesSearchQuery([item.label, item.record.id], query)
    );
  }, [indexedItems, query]);

  const toggleItem = useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  return (
    <Sheet
      testID="offline-stored-items-sheet"
      visible={visible}
      onClose={onClose}
      title={namespace}
      closeLabel={m.commonClose}
      scrollable={false}
    >
      <View style={{ gap: theme.space['3'], flexShrink: 1 }}>
        {status === 'no-permission' ? (
          <EmptyState
            icon="lock-closed-outline"
            tone="gray"
            title={m.screenNoPermissionTitle}
            description={m.screenNoPermissionDescription}
          />
        ) : (
          <>
            <SearchField
              testID="offline-stored-items-search"
              value={query}
              onChangeText={setQuery}
              placeholder={m.offlineSearchItems}
              clearLabel={m.commonClearSearch}
            />

            {status === 'loading' ? (
              <SkeletonRows count={4} loadingLabel={m.commonLoading} />
            ) : status === 'error' ? (
              <ErrorState
                title={m.offlineInventoryError}
                retryLabel={onRetry ? m.commonRetry : undefined}
                onRetry={onRetry}
              />
            ) : filteredItems.length === 0 ? (
              <EmptyState
                icon="search-outline"
                tone="gray"
                title={m.offlineNoMatchingItems}
                actionLabel={query.trim() ? m.commonClearSearch : undefined}
                onAction={query.trim() ? () => setQuery('') : undefined}
              />
            ) : (
              <FlatList
                key={`${scopeKey}:${namespace}`}
                testID={`offline-item-list-${namespace}`}
                data={filteredItems}
                keyExtractor={(entry) => entry.record.id}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                  gap: theme.space['2'],
                  paddingBottom: theme.space['4'],
                }}
                renderItem={({ item }) => {
                  const expanded = expandedIds.has(item.record.id);
                  const bytes = expanded
                    ? measurePayloadBytes(item.record)
                    : null;
                  const fetchedText = expanded
                    ? formatOfflineTimestamp(item.record.fetchedAt, locale)
                    : '';

                  return (
                    <Card
                      testID={`offline-stored-item-${item.record.id}`}
                      padded={false}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={item.label}
                        accessibilityState={{ expanded }}
                        onPress={() => toggleItem(item.record.id)}
                        style={({ pressed }) => [
                          styles.itemHeader,
                          {
                            minHeight: theme.mobile.touchTarget,
                            paddingHorizontal: theme.space['3'],
                            paddingVertical: theme.space['2'],
                            backgroundColor: pressed
                              ? theme.colors.hover
                              : 'transparent',
                          },
                        ]}
                      >
                        <Text variant="ui-sm" style={styles.itemLabel}>
                          {item.label}
                        </Text>
                        <Ionicons
                          name={expanded ? 'chevron-up' : 'chevron-down'}
                          size={16}
                          color={theme.colors.mutedForeground}
                          accessible={false}
                          importantForAccessibility="no"
                        />
                      </Pressable>

                      {expanded && bytes !== null ? (
                        <View
                          testID={`offline-stored-item-details-${item.record.id}`}
                          style={[
                            styles.itemDetails,
                            {
                              borderTopColor: theme.colors.border,
                              paddingHorizontal: theme.space['3'],
                              paddingVertical: theme.space['2'],
                              gap: theme.space['1'],
                            },
                          ]}
                        >
                          <Text variant="small" tone="muted">
                            {formatMessage(
                              m.offlineStoredItemId,
                              { id: item.record.id },
                              locale
                            )}
                          </Text>
                          <Text variant="small" tone="muted">
                            {formatMessage(
                              m.offlineLogicalBytes,
                              { bytes: String(bytes) },
                              locale
                            )}
                          </Text>
                          <Text variant="small" tone="muted">
                            {formatMessage(
                              m.offlineLastFetch,
                              { time: fetchedText },
                              locale
                            )}
                          </Text>
                        </View>
                      ) : null}
                    </Card>
                  );
                }}
              />
            )}
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemLabel: {
    flex: 1,
  },
  itemDetails: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
