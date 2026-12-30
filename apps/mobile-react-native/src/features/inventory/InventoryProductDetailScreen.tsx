import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
  useScopedSubmitLock,
} from '../../ui';
import {
  formatInventoryDateTime,
  formatInventoryMoney,
  formatInventoryNumber,
} from './formatters';
import type { InventoryProduct, InventoryStockHistoryEntry } from './types';

export interface InventoryProductDetailScreenProps {
  /** Required account and workspace scope key; closes dialogs and ignores late answers on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  notFound?: boolean;
  locale?: Locale;
  workspaceCurrency: string;
  product: InventoryProduct | null;
  history?: readonly InventoryStockHistoryEntry[];
  historyError?: boolean;
  hasMoreHistory?: boolean;
  loadingMoreHistory?: boolean;
  refreshing?: boolean;
  canManageCatalog?: boolean;
  /** True for view-stock OR create-sales (allows viewing list-row stock summary). */
  canViewStock?: boolean;
  /** True only for view-stock / adjust-stock (gates stock history). */
  canReadStockDetail?: boolean;
  canAdjustStock?: boolean;
  onEdit?: (product: InventoryProduct) => void;
  onAdjustStock?: (product: InventoryProduct) => void;
  onDelete?: (product: InventoryProduct) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onLoadMoreHistory?: () => void;
  onRetryHistory?: () => void;
  onRefresh?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

export function InventoryProductDetailScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  notFound = false,
  locale = 'en',
  workspaceCurrency,
  product,
  history = [],
  historyError = false,
  hasMoreHistory = false,
  loadingMoreHistory = false,
  refreshing = false,
  canManageCatalog = false,
  canViewStock = false,
  canReadStockDetail = false,
  canAdjustStock = false,
  onEdit,
  onAdjustStock,
  onDelete,
  onDeleteError,
  onLoadMoreHistory,
  onRetryHistory,
  onRefresh,
  onRetry,
  onBack,
}: InventoryProductDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const lockScope = `${scopeKey}::${product?.id ?? 'none'}::${isNoPermission ? 'denied' : 'ok'}`;

  useEffect(() => {
    setConfirmDelete(false);
    setDeleteError(null);
  }, [lockScope]);

  const { isLocked: isDeleting, run: runDelete } = useScopedSubmitLock({
    scopeToken: lockScope,
    onError: (error) => {
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onDeleteError?.(error);
    },
  });

  const canEdit = canManageCatalog && !notFound;
  const canAdjust = canAdjustStock && !notFound;
  const title = isNoPermission
    ? m.inventoryProductDetailsTitle
    : product?.name.trim() || m.inventoryProductDetailsTitle;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !product ? 'empty' : status;

  return (
    <Screen
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && product && canEdit ? (
          <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
            {onEdit ? (
              <IconButton
                icon="create-outline"
                accessibilityLabel={m.inventoryEditProduct}
                onPress={() => onEdit(product)}
                testID="inventory-detail-edit"
              />
            ) : null}
            {onDelete ? (
              <IconButton
                icon="trash-outline"
                variant="destructive"
                accessibilityLabel={m.commonDelete}
                onPress={() => {
                  setDeleteError(null);
                  setConfirmDelete(true);
                }}
                testID="inventory-detail-delete"
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && product !== null}
        errorBanner={isNoPermission ? null : (deleteError ?? errorBanner)}
        emptyIcon="cube-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: notFound
            ? m.inventoryDetailNotFound
            : m.inventoryDetailEmpty,
          errorTitle: m.inventoryDetailLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {product ? (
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
            {notFound ? (
              <Banner tone="warning" title={m.inventoryDetailNotFound} />
            ) : null}

            {canAdjust && onAdjustStock ? (
              <Button
                label={m.inventoryAdjustStock}
                variant="secondary"
                icon="swap-vertical-outline"
                onPress={() => onAdjustStock(product)}
                fullWidth
                testID="inventory-detail-adjust-stock"
              />
            ) : null}

            {canViewStock ? (
              <Section title={m.inventoryDetailStock} grouped={false}>
                {product.stockRows.length === 0 ? (
                  <EmptyState
                    icon="layers-outline"
                    title={m.inventoryItemNoStock}
                  />
                ) : (
                  <View style={{ gap: theme.space['2'] }}>
                    {product.stockRows.map((row) => {
                      const amountText =
                        row.amount === null
                          ? m.inventoryStockUnlimited
                          : `${formatInventoryNumber(row.amount, locale)} ${row.unitName}`;
                      const priceText = formatInventoryMoney(
                        row.price,
                        workspaceCurrency,
                        locale
                      );
                      return (
                        <Card
                          key={row.id}
                          testID={`inventory-detail-stock-row-${row.id}`}
                        >
                          <View style={{ gap: theme.space['1.5'] }}>
                            <Text variant="ui">{row.warehouseName}</Text>
                            <View
                              style={[
                                styles.badges,
                                { gap: theme.space['1.5'] },
                              ]}
                            >
                              <Badge label={amountText} tone="blue" calm />
                              <Badge label={priceText} tone="neutral" calm />
                              {row.minAmount !== null ? (
                                <Badge
                                  label={formatMessage(
                                    m.inventoryDetailMinimum,
                                    {
                                      amount: formatInventoryNumber(
                                        row.minAmount,
                                        locale
                                      ),
                                    },
                                    locale
                                  )}
                                  tone="orange"
                                  calm
                                />
                              ) : null}
                            </View>
                          </View>
                        </Card>
                      );
                    })}
                  </View>
                )}
              </Section>
            ) : null}

            {canReadStockDetail ? (
              <Section title={m.inventoryDetailHistory} grouped={false}>
                <View
                  testID="inventory-detail-history-section"
                  style={{ gap: theme.space['2'] }}
                >
                  {historyError ? (
                    <Banner
                      tone="error"
                      title={m.inventoryDetailHistoryFailed}
                      actionLabel={onRetryHistory ? m.commonRetry : undefined}
                      onAction={onRetryHistory}
                    />
                  ) : history.length === 0 ? (
                    <EmptyState
                      icon="time-outline"
                      title={m.inventoryDetailHistoryEmpty}
                    />
                  ) : (
                    <>
                      {history.map((entry) => {
                        const formattedDelta = formatInventoryNumber(
                          Math.abs(entry.delta),
                          locale
                        );
                        const sign =
                          entry.delta > 0
                            ? `+${formattedDelta}`
                            : entry.delta < 0
                              ? `\u2212${formattedDelta}`
                              : formattedDelta;
                        const subtitle = [
                          entry.warehouseName,
                          entry.actorName,
                          formatInventoryDateTime(entry.occurredAt, locale),
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <Card key={entry.id} padded={false}>
                            <ListRow
                              title={`${sign} ${entry.unitName ?? ''}`.trim()}
                              subtitle={subtitle}
                              value={
                                entry.resultingAmount === null
                                  ? m.inventoryStockUnlimited
                                  : formatInventoryNumber(
                                      entry.resultingAmount,
                                      locale
                                    )
                              }
                            />
                          </Card>
                        );
                      })}
                      {hasMoreHistory && onLoadMoreHistory ? (
                        <Button
                          label={m.commonLoadMore}
                          variant="outline"
                          loading={loadingMoreHistory}
                          onPress={onLoadMoreHistory}
                        />
                      ) : null}
                    </>
                  )}
                </View>
              </Section>
            ) : null}

            <Section title={m.inventoryDetailInfo}>
              <ListRow
                title={m.inventoryProductCategory}
                value={product.categoryName ?? '—'}
                divider
              />
              <ListRow
                title={m.inventoryProductManufacturer}
                value={
                  product.manufacturerName ?? m.inventoryNoLinkedManufacturer
                }
                divider
              />
              <ListRow
                title={m.inventoryProductOwner}
                value={product.ownerName ?? '—'}
                divider
              />
              <ListRow
                title={m.inventoryProductFinanceCategory}
                value={
                  product.financeCategoryName ??
                  m.inventoryNoLinkedFinanceCategory
                }
                divider={Boolean(product.description || product.usage)}
              />
              {product.description ? (
                <ListRow
                  title={m.inventoryProductDescription}
                  subtitle={product.description}
                  divider={Boolean(product.usage)}
                />
              ) : null}
              {product.usage ? (
                <ListRow
                  title={m.inventoryProductUsage}
                  subtitle={product.usage}
                />
              ) : null}
            </Section>
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      <Dialog
        visible={
          !isNoPermission && confirmDelete && product !== null && canEdit
        }
        title={m.commonDelete}
        description={m.inventoryProductDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeleting}
        onCancel={() => {
          if (!isDeleting) setConfirmDelete(false);
        }}
        onConfirm={() => {
          if (!product || !onDelete) return;
          const target = product;
          setDeleteError(null);
          runDelete(async (isCurrent) => {
            await onDelete(target);
            if (!isCurrent()) return;
            setConfirmDelete(false);
          });
        }}
        testID="inventory-detail-delete-dialog"
      >
        {deleteError ? (
          <Banner
            tone="error"
            title={deleteError}
            testID="inventory-detail-delete-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
