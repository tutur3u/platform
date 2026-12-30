import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
  useScopedSubmitLock,
} from '../../ui';
import { formatInventoryDate } from './formatters';
import { InventorySalesPeriodSheet } from './InventorySalesPeriodSheet';
import type {
  InventoryOption,
  InventorySalesPeriod,
  InventorySalesPeriodDraft,
} from './types';

export interface InventorySalesPeriodsScreenProps {
  /** Required account and workspace scope key; closes open sheets and ignores late answers on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  periods: readonly InventorySalesPeriod[];
  products: readonly InventoryOption[];
  canCreateSales?: boolean;
  canUpdateSales?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSavePeriod?: (draft: InventorySalesPeriodDraft) => void | Promise<void>;
  onToggleArchive?: (period: InventorySalesPeriod) => void | Promise<void>;
  onPickDate?: (
    field: 'startsAt' | 'endsAt',
    current: string | null,
    apply: (isoDate: string) => void
  ) => void;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface PeriodRowProps {
  period: InventorySalesPeriod;
  locale: Locale;
  activeLabel: string;
  archivedLabel: string;
  archiveActionLabel: string;
  restoreActionLabel: string;
  canUpdate: boolean;
  archiving: boolean;
  onEdit: (period: InventorySalesPeriod) => void;
  onToggleArchive?: (period: InventorySalesPeriod) => void;
}

const SalesPeriodRow = React.memo(function SalesPeriodRow({
  period,
  locale,
  activeLabel,
  archivedLabel,
  archiveActionLabel,
  restoreActionLabel,
  canUpdate,
  archiving,
  onEdit,
  onToggleArchive,
}: PeriodRowProps) {
  const theme = useTheme();
  const range = [
    period.startsAt ? formatInventoryDate(period.startsAt, locale) : null,
    period.endsAt ? formatInventoryDate(period.endsAt, locale) : null,
  ]
    .filter(Boolean)
    .join(' – ');

  return (
    <Card
      testID={`inventory-period-${period.id}`}
      onPress={canUpdate ? () => onEdit(period) : undefined}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
        <View style={[styles.flex, { gap: theme.space['1'] }]}>
          <Text variant="ui">{period.name}</Text>
          {range.length > 0 ? (
            <Text variant="body-sm" tone="muted">
              {range}
            </Text>
          ) : null}
          <Badge
            label={period.archived ? archivedLabel : activeLabel}
            tone={period.archived ? 'gray' : 'green'}
            calm
          />
        </View>
        {canUpdate && onToggleArchive ? (
          <IconButton
            icon={period.archived ? 'refresh-outline' : 'archive-outline'}
            accessibilityLabel={
              period.archived ? restoreActionLabel : archiveActionLabel
            }
            disabled={archiving}
            onPress={() => onToggleArchive(period)}
            testID={`inventory-period-archive-${period.id}`}
          />
        ) : null}
      </View>
    </Card>
  );
});

export function InventorySalesPeriodsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  periods,
  products,
  canCreateSales = false,
  canUpdateSales = false,
  saving = false,
  refreshing = false,
  onRefresh,
  onSavePeriod,
  onToggleArchive,
  onPickDate,
  onSaveError,
  onRetry,
  onBack,
}: InventorySalesPeriodsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingPeriod, setEditingPeriod] =
    useState<InventorySalesPeriod | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const lockScope = `${scopeKey}::${isNoPermission ? 'denied' : 'ok'}`;

  useEffect(() => {
    setEditorOpen(false);
    setEditingPeriod(null);
    setActionError(null);
  }, [lockScope]);

  const { isLocked: isArchiving, run: runArchive } = useScopedSubmitLock({
    scopeToken: lockScope,
    locked: saving,
    onError: (error) => {
      setActionError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onSaveError?.(error);
    },
  });

  const handleToggleArchive = useCallback(
    (period: InventorySalesPeriod) => {
      if (isNoPermission || !onToggleArchive) return;
      setActionError(null);
      runArchive(() => onToggleArchive(period));
    },
    [isNoPermission, onToggleArchive, runArchive]
  );

  const openEditor = useCallback((period: InventorySalesPeriod | null) => {
    setEditingPeriod(period);
    setEditorOpen(true);
  }, []);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<InventorySalesPeriod>) => (
      <SalesPeriodRow
        period={item}
        locale={locale}
        activeLabel={m.commonActive}
        archivedLabel={m.commonArchived}
        archiveActionLabel={m.inventorySalesPeriodArchive}
        restoreActionLabel={m.inventorySalesPeriodRestore}
        canUpdate={canUpdateSales}
        archiving={isArchiving}
        onEdit={openEditor}
        onToggleArchive={onToggleArchive ? handleToggleArchive : undefined}
      />
    ),
    [
      canUpdateSales,
      handleToggleArchive,
      isArchiving,
      locale,
      m.commonActive,
      m.commonArchived,
      m.inventorySalesPeriodArchive,
      m.inventorySalesPeriodRestore,
      onToggleArchive,
      openEditor,
    ]
  );

  return (
    <Screen
      title={m.inventorySalesPeriodsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && canCreateSales && onSavePeriod ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={m.inventorySalesPeriodCreate}
            onPress={() => openEditor(null)}
            testID="inventory-periods-create"
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && periods.length > 0}
        errorBanner={isNoPermission ? null : (actionError ?? errorBanner)}
        emptyIcon="calendar-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryManageEmpty,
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
          data={periods}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title={m.inventorySalesPeriodsTitle}
              description={m.inventorySalesPeriodCreateDescription}
            />
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>

      <InventorySalesPeriodSheet
        visible={editorOpen && !isNoPermission}
        locale={locale}
        scopeKey={scopeKey}
        canManage={editingPeriod ? canUpdateSales : canCreateSales}
        initialPeriod={editingPeriod}
        products={products}
        saving={saving}
        onClose={() => setEditorOpen(false)}
        onSave={onSavePeriod}
        onSaveError={onSaveError}
        onPickDate={onPickDate}
      />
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
