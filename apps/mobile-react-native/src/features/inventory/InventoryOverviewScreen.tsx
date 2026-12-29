import React from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatInventoryDateTime, formatInventoryNumber } from './formatters';
import type { InventoryProduct, InventoryStockHealth } from './types';

export interface InventoryOverviewScreenProps {
  /** Required account and workspace scope key; resets scoped scroll state on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  stockHealth: InventoryStockHealth;
  pendingOfflineCount?: number;
  lowStockProducts: readonly InventoryProduct[];
  canAdjustStock?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onOpenProducts: () => void;
  onOpenManage: () => void;
  onOpenAuditLogs: () => void;
  onSelectProduct: (product: InventoryProduct) => void;
  onAdjustStock?: (product: InventoryProduct) => void;
  onOpenPendingChanges?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface LowStockRowProps {
  product: InventoryProduct;
  locale: Locale;
  untitledLabel: string;
  adjustLabel: string;
  canAdjust: boolean;
  onSelect: (product: InventoryProduct) => void;
  onAdjust?: (product: InventoryProduct) => void;
}

const LowStockRow = React.memo(function LowStockRow({
  product,
  locale,
  untitledLabel,
  adjustLabel,
  canAdjust,
  onSelect,
  onAdjust,
}: LowStockRowProps) {
  const theme = useTheme();
  const name = product.name.trim() || untitledLabel;
  const firstRow = product.stockRows[0];
  const subtitle = firstRow
    ? `${firstRow.warehouseName} · ${formatInventoryNumber(firstRow.amount ?? 0, locale)} ${firstRow.unitName}`
    : undefined;

  return (
    <Card
      testID={`inventory-low-stock-${product.id}`}
      onPress={() => onSelect(product)}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
        <View style={styles.flex}>
          <Text variant="ui" numberOfLines={1}>
            {name}
          </Text>
          {subtitle ? (
            <Text variant="body-sm" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {canAdjust && onAdjust ? (
          <Button
            label={adjustLabel}
            size="sm"
            variant="outline"
            onPress={() => onAdjust(product)}
            testID={`inventory-low-stock-adjust-${product.id}`}
          />
        ) : null}
      </View>
    </Card>
  );
});

export function InventoryOverviewScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  stockHealth,
  pendingOfflineCount = 0,
  lowStockProducts,
  canAdjustStock = false,
  refreshing = false,
  onRefresh,
  onOpenProducts,
  onOpenManage,
  onOpenAuditLogs,
  onSelectProduct,
  onAdjustStock,
  onOpenPendingChanges,
  onRetry,
  onBack,
}: InventoryOverviewScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const hasSavedContent =
    stockHealth.status === 'ready' || lowStockProducts.length > 0;

  const renderMetric = (label: string, value: number | null | undefined) => (
    <Card style={styles.metricCard}>
      <Text variant="heading">
        {value === null || value === undefined
          ? '—'
          : formatInventoryNumber(value, locale)}
      </Text>
      <Text variant="small" tone="muted">
        {label}
      </Text>
    </Card>
  );

  return (
    <Screen title={m.inventoryTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && hasSavedContent}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="cube-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryItemsEmptyTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          {pendingOfflineCount > 0 ? (
            <Banner
              tone="warning"
              title={formatMessage(
                m.inventoryRedesignPendingCount,
                { count: pendingOfflineCount },
                locale
              )}
              actionLabel={onOpenPendingChanges ? m.financeViewAll : undefined}
              onAction={onOpenPendingChanges}
              testID="inventory-pending-offline-banner"
            />
          ) : null}

          <Section title={m.inventoryStockHealthTitle} grouped={false}>
            {stockHealth.status === 'denied' ? (
              <Banner
                tone="info"
                title={m.inventoryStockHealthDenied}
                testID="inventory-health-denied"
              />
            ) : stockHealth.status === 'unavailable' ? (
              <Banner
                tone="warning"
                title={m.inventoryStockHealthUnavailable}
                actionLabel={onRetry ? m.commonRetry : undefined}
                onAction={onRetry}
                testID="inventory-health-unavailable"
              />
            ) : stockHealth.status === 'loading' ? (
              <Banner tone="info" title={m.inventoryStockHealthLoading} />
            ) : (
              <View style={{ gap: theme.space['2'] }}>
                {stockHealth.incomplete ? (
                  <Banner
                    tone="warning"
                    title={m.inventoryStockHealthIncomplete}
                  />
                ) : null}
                <View style={[styles.metricGrid, { gap: theme.space['2'] }]}>
                  {renderMetric(
                    m.inventoryStockHealthActive,
                    stockHealth.activeProducts
                  )}
                  {renderMetric(
                    m.inventoryStockHealthLow,
                    stockHealth.lowStockRows
                  )}
                  {renderMetric(
                    m.inventoryStockHealthOut,
                    stockHealth.outOfStockRows
                  )}
                  {renderMetric(
                    m.inventoryStockHealthUnlimited,
                    stockHealth.unlimitedRows
                  )}
                </View>
                {stockHealth.asOfUtc ? (
                  <Text
                    variant="small"
                    tone="muted"
                    testID="inventory-health-as-of"
                  >
                    {formatMessage(
                      m.inventoryStockHealthAsOf,
                      {
                        timestamp: formatInventoryDateTime(
                          stockHealth.asOfUtc,
                          locale
                        ),
                      },
                      locale
                    )}
                  </Text>
                ) : null}
              </View>
            )}
          </Section>

          <Section
            title={m.inventoryOverviewLowStock}
            grouped={false}
            trailing={
              <Button
                label={m.financeViewAll}
                variant="ghost"
                size="sm"
                onPress={onOpenProducts}
                testID="inventory-view-all-products"
              />
            }
          >
            {lowStockProducts.length === 0 ? (
              <EmptyState
                icon="checkmark-circle-outline"
                tone="green"
                title={m.inventoryNoLowStockProducts}
              />
            ) : (
              lowStockProducts
                .slice(0, 5)
                .map((product) => (
                  <LowStockRow
                    key={product.id}
                    product={product}
                    locale={locale}
                    untitledLabel={m.inventoryProductUntitled}
                    adjustLabel={m.inventoryAdjustStock}
                    canAdjust={canAdjustStock}
                    onSelect={onSelectProduct}
                    onAdjust={onAdjustStock}
                  />
                ))
            )}
          </Section>

          <Section title={m.inventoryManageLabel}>
            <ListRow
              title={m.inventoryProductsLabel}
              leadingIcon="cube-outline"
              leadingTone="blue"
              showChevron
              divider
              onPress={onOpenProducts}
              testID="inventory-nav-products"
            />
            <ListRow
              title={m.inventoryManageLabel}
              leadingIcon="settings-outline"
              leadingTone="purple"
              showChevron
              divider
              onPress={onOpenManage}
              testID="inventory-nav-manage"
            />
            <ListRow
              title={m.inventoryAuditLabel}
              leadingIcon="time-outline"
              leadingTone="orange"
              showChevron
              onPress={onOpenAuditLogs}
              testID="inventory-nav-audit"
            />
          </Section>
        </ScrollView>
      </ScreenStateGate>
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
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  metricCard: { flexBasis: '47%', flexGrow: 1 },
});
