import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
  Select,
  Text,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { formatInventoryDateTime, formatInventoryNumber } from './formatters';
import { InventorySaleDetailSheet } from './InventorySaleDetailSheet';
import { InventorySalesTotalsCard } from './InventorySalesTotalsCard';
import {
  filterInventorySales,
  formatExactMoney,
  isFinishedInventorySale,
} from './partsLogic';
import type {
  InventorySaleDetail,
  InventorySaleDetailState,
  InventorySaleSummary,
  InventorySalesPeriodOption,
} from './partsTypes';

export interface InventorySalesScreenProps {
  /** Required account + workspace scope key; resets search and open sheets on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  limitedData?: boolean;
  locale?: Locale;
  showAmounts?: boolean;
  onToggleShowAmounts?: () => void;
  sales: readonly InventorySaleSummary[];
  salesPeriods: readonly InventorySalesPeriodOption[];
  periodsAvailable?: boolean;
  selectedPeriodId: string | null;
  onSelectPeriod: (periodId: string | null) => void;
  canViewSales?: boolean;
  canCreateSales?: boolean;
  canUpdateSales?: boolean;
  canDeleteSales?: boolean;
  isPendingSale?: (saleId: string) => boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
  /** Optional navigation callback when checkout is wired by the host app. */
  onOpenCheckout?: () => void;
  selectedSaleId?: string | null;
  selectedSaleState?: InventorySaleDetailState;
  selectedSaleDetail?: InventorySaleDetail | null;
  selectedSaleCurrency?: string | null;
  selectedSaleError?: string | null;
  onSelectSale?: (sale: InventorySaleSummary) => void;
  onCloseSaleDetail?: () => void;
  onRetrySaleDetail?: () => void | Promise<void>;
  onEditSale?: (sale: InventorySaleDetail) => void | Promise<void>;
  onDeleteSale?: (sale: InventorySaleDetail) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
}

interface SaleRowProps {
  sale: InventorySaleSummary;
  locale: Locale;
  showAmounts: boolean;
  pending: boolean;
  fallbackTitle: string;
  itemsTemplate: string;
  queuedLabel: string;
  hiddenLabel: string;
  unreadableLabel: string;
  unknownCurrencyLabel: string;
  onSelect?: (sale: InventorySaleSummary) => void;
}

const InventorySaleRow = React.memo(function InventorySaleRow({
  sale,
  locale,
  showAmounts,
  pending,
  fallbackTitle,
  itemsTemplate,
  queuedLabel,
  hiddenLabel,
  unreadableLabel,
  unknownCurrencyLabel,
  onSelect,
}: SaleRowProps) {
  const theme = useTheme();
  const title = sale.notice?.trim() || fallbackTitle;
  const createdLabel = sale.createdAt
    ? formatInventoryDateTime(sale.createdAt, locale)
    : null;
  const itemsLabel = formatMessage(
    itemsTemplate,
    { count: sale.itemsCount },
    locale
  );
  const metadata = [sale.customerName?.trim(), createdLabel, itemsLabel]
    .filter((part): part is string => Boolean(part))
    .join(' · ');

  const amount = sale.pendingCreate
    ? null
    : formatExactMoney(sale.paidAmount, sale.currency, {
        locale,
        showAmounts,
        hiddenLabel,
        unreadableLabel,
        unknownCurrencyLabel,
      });

  const rowA11yLabel = [
    title,
    metadata,
    sale.pendingCreate ? queuedLabel : amount?.accessibilityLabel,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Card
      testID={`inventory-sale-row-${sale.id}`}
      onPress={onSelect ? () => onSelect(sale) : undefined}
      accessibilityLabel={rowA11yLabel}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={{ gap: theme.space['1.5'] }}>
        <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
          <Text variant="ui" numberOfLines={2} style={styles.flex}>
            {title}
          </Text>
          {sale.pendingCreate || pending ? (
            <Badge label={queuedLabel} tone="orange" calm />
          ) : null}
        </View>

        {metadata.length > 0 ? (
          <Text variant="body-sm" tone="muted" numberOfLines={2}>
            {metadata}
          </Text>
        ) : null}

        {amount !== null ? (
          <Text
            variant="ui-sm"
            accessibilityLabel={amount.accessibilityLabel}
            testID={`inventory-sale-amount-${sale.id}`}
          >
            {amount.text}
          </Text>
        ) : null}
      </View>
    </Card>
  );
});

export function InventorySalesScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  limitedData = false,
  locale = 'en',
  showAmounts = true,
  onToggleShowAmounts,
  sales,
  salesPeriods,
  periodsAvailable = true,
  selectedPeriodId,
  onSelectPeriod,
  canViewSales = false,
  canCreateSales = false,
  canUpdateSales = false,
  canDeleteSales = false,
  isPendingSale,
  hasMore = false,
  loadingMore = false,
  refreshing = false,
  onRefresh,
  onLoadMore,
  onRetry,
  onBack,
  onOpenCheckout,
  selectedSaleId = null,
  selectedSaleState = 'loading',
  selectedSaleDetail = null,
  selectedSaleCurrency,
  selectedSaleError = null,
  onSelectSale,
  onCloseSaleDetail,
  onRetrySaleDetail,
  onEditSale,
  onDeleteSale,
  onDeleteError,
}: InventorySalesScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const prevScopeRef = useRef(scopeKey);
  const onCloseSaleDetailRef = useRef(onCloseSaleDetail);
  onCloseSaleDetailRef.current = onCloseSaleDetail;

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setSearchQuery('');
      onCloseSaleDetailRef.current?.();
    }
  }, [scopeKey]);

  const effectiveStatus: ScreenStatus = !canViewSales
    ? 'no-permission'
    : status;
  const isNoPermission = effectiveStatus === 'no-permission';

  const periodOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.inventorySalesPeriodsAll },
      ...salesPeriods.map((period) => ({
        value: period.id,
        label: `${period.name} · ${formatInventoryNumber(period.saleCount, locale)}`,
        description: period.archived ? m.commonArchived : undefined,
      })),
    ],
    [locale, m.commonArchived, m.inventorySalesPeriodsAll, salesPeriods]
  );

  const visibleSales = useMemo(
    () => filterInventorySales(sales, searchQuery),
    [sales, searchQuery]
  );

  const effectiveErrorBanner =
    errorBanner ?? (limitedData ? m.inventoryRedesignLimitedData : null);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<InventorySaleSummary>) => (
      <InventorySaleRow
        sale={item}
        locale={locale}
        showAmounts={showAmounts}
        pending={Boolean(item.pendingSync || isPendingSale?.(item.id))}
        fallbackTitle={m.inventorySalesFallbackTitle}
        itemsTemplate={m.inventorySalesItemsCount}
        queuedLabel={m.offlineEditQueued}
        hiddenLabel={m.financeHiddenAmount}
        unreadableLabel={m.financeUnreadableAmount}
        unknownCurrencyLabel={m.inventoryStockHealthUnknown}
        onSelect={isFinishedInventorySale(item) ? onSelectSale : undefined}
      />
    ),
    [
      isPendingSale,
      locale,
      m.financeHiddenAmount,
      m.financeUnreadableAmount,
      m.inventorySalesFallbackTitle,
      m.inventorySalesItemsCount,
      m.inventoryStockHealthUnknown,
      m.offlineEditQueued,
      onSelectSale,
      showAmounts,
    ]
  );

  const headerRight = isNoPermission ? null : (
    <View style={[styles.headerRow, { gap: theme.space['1'] }]}>
      {onToggleShowAmounts ? (
        <IconButton
          icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
          accessibilityLabel={
            showAmounts ? m.financeHideAmounts : m.financeShowAmounts
          }
          onPress={onToggleShowAmounts}
          testID="inventory-sales-toggle-amounts"
        />
      ) : null}
      {canCreateSales && onOpenCheckout ? (
        <IconButton
          icon="add"
          variant="primary"
          accessibilityLabel={m.inventoryCheckoutTitle}
          onPress={onOpenCheckout}
          testID="inventory-sales-checkout"
        />
      ) : null}
    </View>
  );

  const isSearching = searchQuery.trim().length > 0;
  const selectedSaleSummary =
    selectedSaleId !== null
      ? (sales.find((sale) => sale.id === selectedSaleId) ?? null)
      : null;
  const canOpenSelectedSale =
    !isNoPermission &&
    selectedSaleId !== null &&
    (selectedSaleSummary === null ||
      isFinishedInventorySale(selectedSaleSummary)) &&
    (selectedSaleDetail === null ||
      selectedSaleDetail.id !== selectedSaleId ||
      isFinishedInventorySale(selectedSaleDetail));

  return (
    <Screen
      title={m.inventorySalesLabel}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={headerRight}
      testID="inventory-sales-screen"
    >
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
            testID="inventory-sales-search"
          />

          <Select<string>
            key={scopeKey}
            label={m.inventorySalesPeriodAssignmentLabel}
            value={selectedPeriodId ?? ''}
            options={periodOptions}
            placeholder={m.inventorySalesPeriodsAll}
            closeLabel={m.commonClose}
            onChange={(next) => onSelectPeriod(next.length === 0 ? null : next)}
            testID="inventory-sales-period-select"
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && sales.length > 0}
        errorBanner={isNoPermission ? null : effectiveErrorBanner}
        emptyIcon="receipt-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventorySalesRecentTitle,
          emptyDescription: m.inventorySalesEmpty,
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
          data={visibleSales}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListHeaderComponent={
            <View
              style={{
                gap: theme.space['3'],
                marginBottom: theme.space['3'],
              }}
            >
              <InventorySalesTotalsCard
                sales={sales}
                isPending={isPendingSale}
                showAmounts={showAmounts}
                locale={locale}
              />

              {visibleSales.length > 0 ? (
                <Text variant="label" tone="muted">
                  {m.inventorySalesRecentTitle}
                </Text>
              ) : null}
            </View>
          }
          ListEmptyComponent={
            isSearching ? (
              <EmptyState
                icon="search-outline"
                tone="gray"
                title={m.commonNoSearchResults}
                actionLabel={m.commonClearSearch}
                onAction={() => setSearchQuery('')}
                testID="inventory-sales-no-search-results"
              />
            ) : (
              <EmptyState
                icon="receipt-outline"
                tone="blue"
                title={m.inventorySalesRecentTitle}
                description={m.inventorySalesEmpty}
                testID="inventory-sales-empty"
              />
            )
          }
          ListFooterComponent={
            hasMore && onLoadMore ? (
              <Button
                label={m.commonLoadMore}
                variant="outline"
                loading={loadingMore}
                onPress={onLoadMore}
                style={{ marginTop: theme.space['2'] }}
                testID="inventory-sales-load-more"
              />
            ) : null
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>

      {canOpenSelectedSale && selectedSaleId !== null ? (
        <InventorySaleDetailSheet
          visible
          scopeKey={scopeKey}
          saleId={selectedSaleId}
          state={selectedSaleState}
          sale={selectedSaleDetail}
          currency={selectedSaleCurrency}
          offline={offline}
          errorBanner={selectedSaleError}
          locale={locale}
          showAmounts={showAmounts}
          canUpdateSales={canUpdateSales}
          canDeleteSales={canDeleteSales}
          salesPeriods={salesPeriods}
          periodsAvailable={periodsAvailable}
          onClose={() => onCloseSaleDetail?.()}
          onRetry={onRetrySaleDetail}
          onEditSale={onEditSale}
          onDeleteSale={onDeleteSale}
          onDeleteError={onDeleteError}
        />
      ) : null}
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
});
