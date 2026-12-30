import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Card, EmptyState, ListRow, Section, Text, useTheme } from '../../ui';
import {
  formatOfflineTimestamp,
  formatStorageBytes,
  offlineCollectionLabel,
} from './offlineStorageLogic';
import type { OfflineModuleId, OfflineNamespaceInventory } from './partsTypes';

export interface OfflineModuleStorageSectionProps {
  moduleId: OfflineModuleId;
  totalBytes: number;
  pendingCount: number;
  rows: readonly OfflineNamespaceInventory[];
  query: string;
  canEvict: boolean;
  detailsExpanded: boolean;
  locale?: Locale;
  onClearSearch: () => void;
  onOpenNamespace: (namespace: string) => void;
  onRequestEvict: () => void;
  onToggleDetails: () => void;
}

export function OfflineModuleStorageSection({
  moduleId,
  totalBytes,
  pendingCount,
  rows,
  query,
  canEvict,
  detailsExpanded,
  locale = 'en',
  onClearSearch,
  onOpenNamespace,
  onRequestEvict,
  onToggleDetails,
}: OfflineModuleStorageSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['5'] }}>
      <Section title={m.offlineStoredOnDevice}>
        <ListRow
          testID="offline-storage-summary"
          title={m.offlineStorageUsed}
          subtitle={formatMessage(
            m.offlineQueuedChanges,
            { count: pendingCount },
            locale
          )}
          value={formatStorageBytes(totalBytes, locale)}
          leadingIcon="hardware-chip-outline"
          divider
        />
        {rows.length === 0 ? (
          <View style={{ padding: theme.space['4'] }}>
            <EmptyState
              testID="offline-no-stored-collections"
              icon="search-outline"
              tone="gray"
              title={m.offlineNoStoredItems}
              actionLabel={query.trim() ? m.commonClearSearch : undefined}
              onAction={query.trim() ? onClearSearch : undefined}
            />
          </View>
        ) : (
          rows.map((row, idx) => (
            <ListRow
              key={row.namespace}
              testID={`offline-collection-${row.namespace}`}
              title={offlineCollectionLabel(row.namespace, moduleId)}
              subtitle={formatMessage(
                m.offlineCollectionSummary,
                {
                  items: row.items,
                  size: formatStorageBytes(row.logicalBytes, locale),
                  time: formatOfflineTimestamp(row.lastFetch, locale),
                },
                locale
              )}
              leadingIcon="server-outline"
              showChevron
              divider={idx < rows.length - 1}
              onPress={() => onOpenNamespace(row.namespace)}
            />
          ))
        )}
      </Section>

      <Section title={m.offlineManageData}>
        <ListRow
          testID="offline-evict-row"
          title={m.offlineEvictTitle}
          subtitle={m.offlineEvictRowDescription}
          leadingIcon="trash-outline"
          destructive
          disabled={!canEvict}
          onPress={canEvict ? onRequestEvict : undefined}
        />
      </Section>

      <Card testID="offline-technical-details" padded={false}>
        <Pressable
          testID="offline-technical-details-toggle"
          accessibilityRole="button"
          accessibilityLabel={m.offlineTechnicalDetails}
          accessibilityState={{ expanded: detailsExpanded }}
          onPress={onToggleDetails}
          style={({ pressed }) => [
            styles.disclosureHeader,
            {
              minHeight: theme.mobile.touchTarget,
              paddingHorizontal: theme.space['4'],
              paddingVertical: theme.space['3'],
              backgroundColor: pressed ? theme.colors.hover : 'transparent',
            },
          ]}
        >
          <View style={[styles.disclosureLeft, { gap: theme.space['2'] }]}>
            <Ionicons
              name="information-circle-outline"
              size={18}
              color={theme.colors.foreground}
              accessible={false}
              importantForAccessibility="no"
            />
            <Text variant="ui-sm">{m.offlineTechnicalDetails}</Text>
          </View>
          <Ionicons
            name={detailsExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>

        {detailsExpanded ? (
          <View
            testID="offline-technical-details-body"
            style={[
              styles.disclosureBody,
              {
                borderTopColor: theme.colors.border,
                paddingHorizontal: theme.space['4'],
                paddingVertical: theme.space['3'],
                gap: theme.space['2'],
              },
            ]}
          >
            <Text variant="small" tone="muted">
              {m.offlineCoverageUnknown}
            </Text>
            <Text variant="small" tone="muted">
              {m.offlineBytesExplanation}
            </Text>
            <Text variant="small" tone="muted">
              {formatMessage(
                m.offlineLogicalBytes,
                { bytes: String(totalBytes) },
                locale
              )}
            </Text>
            <Text variant="small" tone="muted">
              {formatMessage(
                m.offlinePendingCoverage,
                { count: pendingCount },
                locale
              )}
            </Text>
            {rows.map((row) => (
              <View
                key={`tech-${row.namespace}`}
                style={{ gap: theme.space['1'], marginTop: theme.space['2'] }}
              >
                <Text variant="ui-sm">{row.namespace}</Text>
                <Text variant="small" tone="muted">
                  {formatMessage(
                    m.offlineAvailableItems,
                    { items: row.items, snapshots: row.snapshots },
                    locale
                  )}
                </Text>
                <Text variant="small" tone="muted">
                  {formatMessage(
                    m.offlineLogicalBytes,
                    { bytes: String(row.logicalBytes) },
                    locale
                  )}
                </Text>
                <Text variant="small" tone="muted">
                  {row.serverReportedTotal == null
                    ? m.offlineExpectedTotalUnknown
                    : formatMessage(
                        m.offlineExpectedTotal,
                        { count: row.serverReportedTotal },
                        locale
                      )}
                </Text>
                <Text variant="small" tone="muted">
                  {formatMessage(
                    m.offlineFreshness,
                    {
                      stale: row.staleSnapshots,
                      expired: row.expiredSnapshots,
                    },
                    locale
                  )}
                </Text>
                <Text variant="small" tone="muted">
                  {formatMessage(
                    m.offlineLastFetch,
                    { time: formatOfflineTimestamp(row.lastFetch, locale) },
                    locale
                  )}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  disclosureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  disclosureLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  disclosureBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
