import React, { useCallback, useEffect, useState } from 'react';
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
  IconButton,
  Screen,
  ScreenStateGate,
  SearchField,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { formatInventoryNumber } from './formatters';
import {
  InventoryProductFiltersSheet,
  type InventoryProductsFiltersValue,
} from './InventoryProductFiltersSheet';
import type {
  InventoryOption,
  InventoryProduct,
  InventoryProductSort,
  InventoryProductStatusFilter,
  InventoryStockFilter,
} from './types';

export interface InventoryProductsScreenProps {
  /** Required account and workspace scope key; closes open filter sheets on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  products: readonly InventoryProduct[];
  categories: readonly InventoryOption[];
  warehouses: readonly InventoryOption[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  statusFilter: InventoryProductStatusFilter;
  categoryId: string | null;
  warehouseId: string | null;
  stockFilter: InventoryStockFilter;
  sortBy: InventoryProductSort;
  onFiltersChange: (next: InventoryProductsFiltersValue) => void;
  canViewStock?: boolean;
  canManageCatalog?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onSelectProduct: (product: InventoryProduct) => void;
  onCreateProduct?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface ProductRowProps {
  product: InventoryProduct;
  locale: Locale;
  canViewStock: boolean;
  untitledLabel: string;
  archivedLabel: string;
  noStockLabel: string;
  stockHiddenLabel: string;
  unlimitedLabel: string;
  availableTemplate: string;
  locationsTemplate: string;
  onSelect: (product: InventoryProduct) => void;
}

const ProductRow = React.memo(function ProductRow({
  product,
  locale,
  canViewStock,
  untitledLabel,
  archivedLabel,
  noStockLabel,
  stockHiddenLabel,
  unlimitedLabel,
  availableTemplate,
  locationsTemplate,
  onSelect,
}: ProductRowProps) {
  const theme = useTheme();
  const title = product.name.trim() || untitledLabel;

  const stockLabel = (() => {
    if (!canViewStock) return stockHiddenLabel;
    if (product.stockRows.length === 0) return noStockLabel;
    const hasUnlimited = product.stockRows.some((r) => r.amount === null);
    if (hasUnlimited) return unlimitedLabel;
    const total = product.stockRows.reduce(
      (sum, r) => sum + (r.amount ?? 0),
      0
    );
    return formatMessage(
      availableTemplate,
      { amount: formatInventoryNumber(total, locale) },
      locale
    );
  })();

  return (
    <Card
      testID={`inventory-product-row-${product.id}`}
      onPress={() => onSelect(product)}
      accessibilityLabel={title}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={{ gap: theme.space['1.5'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="ui" numberOfLines={2} style={styles.flex}>
            {title}
          </Text>
          {product.archived ? (
            <Badge label={archivedLabel} tone="gray" />
          ) : null}
        </View>
        {product.categoryName ? (
          <Text variant="body-sm" tone="muted" numberOfLines={1}>
            {product.categoryName}
          </Text>
        ) : null}
        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          <Badge
            label={stockLabel}
            tone={canViewStock ? 'blue' : 'neutral'}
            calm
          />
          {canViewStock && product.stockRows.length > 0 ? (
            <Badge
              label={formatMessage(
                locationsTemplate,
                { count: product.stockRows.length },
                locale
              )}
              tone="neutral"
              calm
            />
          ) : null}
        </View>
      </View>
    </Card>
  );
});

export function InventoryProductsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  products,
  categories,
  warehouses,
  searchQuery,
  onSearchChange,
  statusFilter,
  categoryId,
  warehouseId,
  stockFilter,
  sortBy,
  onFiltersChange,
  canViewStock = false,
  canManageCatalog = false,
  hasMore = false,
  loadingMore = false,
  refreshing = false,
  onRefresh,
  onLoadMore,
  onSelectProduct,
  onCreateProduct,
  onRetry,
  onBack,
}: InventoryProductsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    setFiltersOpen(false);
  }, [scopeKey, isNoPermission]);

  const hasActiveFilters =
    statusFilter !== 'active' ||
    categoryId !== null ||
    warehouseId !== null ||
    stockFilter !== 'any' ||
    sortBy !== 'newest';

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<InventoryProduct>) => (
      <ProductRow
        product={item}
        locale={locale}
        canViewStock={canViewStock}
        untitledLabel={m.inventoryProductUntitled}
        archivedLabel={m.inventoryItemArchived}
        noStockLabel={m.inventoryItemNoStock}
        stockHiddenLabel={m.inventoryItemStockHidden}
        unlimitedLabel={m.inventoryStockUnlimited}
        availableTemplate={m.inventoryItemAvailable}
        locationsTemplate={m.inventoryItemLocations}
        onSelect={onSelectProduct}
      />
    ),
    [
      canViewStock,
      locale,
      m.inventoryItemArchived,
      m.inventoryItemAvailable,
      m.inventoryItemLocations,
      m.inventoryItemNoStock,
      m.inventoryItemStockHidden,
      m.inventoryProductUntitled,
      m.inventoryStockUnlimited,
      onSelectProduct,
    ]
  );

  const isFiltered = searchQuery.trim().length > 0 || hasActiveFilters;

  return (
    <Screen
      title={m.inventoryProductsLabel}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? null : (
          <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
            <IconButton
              icon="options-outline"
              selected={hasActiveFilters}
              accessibilityLabel={m.commonFilters}
              onPress={() => setFiltersOpen(true)}
              testID="inventory-products-filters-button"
            />
            {canManageCatalog && onCreateProduct ? (
              <IconButton
                icon="add"
                variant="primary"
                accessibilityLabel={m.inventoryCreateProduct}
                onPress={onCreateProduct}
                testID="inventory-products-create"
              />
            ) : null}
          </View>
        )
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
          }}
        >
          <SearchField
            value={searchQuery}
            onChangeText={onSearchChange}
            placeholder={m.inventorySearchProducts}
            clearLabel={m.commonClearSearch}
            testID="inventory-products-search"
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && products.length > 0}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="cube-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryItemsEmptyTitle,
          emptyDescription: m.inventoryProductsEmpty,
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
          data={products}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="cube-outline"
              title={
                searchQuery.trim().length > 0
                  ? m.inventoryItemsNoMatch
                  : statusFilter === 'archived'
                    ? m.inventoryItemsNoneArchived
                    : isFiltered
                      ? m.inventoryFiltersNoMatch
                      : m.inventoryItemsEmptyTitle
              }
              description={
                searchQuery.trim().length > 0
                  ? m.inventoryItemsNoMatchMessage
                  : m.inventoryProductsEmpty
              }
              actionLabel={
                canManageCatalog && onCreateProduct && !isFiltered
                  ? m.inventoryCreateProduct
                  : undefined
              }
              onAction={onCreateProduct}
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
                testID="inventory-products-load-more"
              />
            ) : null
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>

      <InventoryProductFiltersSheet
        key={scopeKey}
        visible={filtersOpen && !isNoPermission}
        locale={locale}
        value={{ statusFilter, categoryId, warehouseId, stockFilter, sortBy }}
        categories={categories}
        warehouses={warehouses}
        onChange={onFiltersChange}
        onClose={() => setFiltersOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
