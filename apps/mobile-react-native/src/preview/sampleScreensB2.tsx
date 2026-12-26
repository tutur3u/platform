import React from 'react';
import type { Locale } from '../l10n';
import { InventoryAuditLogsScreen } from '../features/inventory/InventoryAuditLogsScreen';
import { InventoryManageScreen } from '../features/inventory/InventoryManageScreen';
import { InventoryOverviewScreen } from '../features/inventory/InventoryOverviewScreen';
import { InventoryProductDetailScreen } from '../features/inventory/InventoryProductDetailScreen';
import { InventoryProductEditorScreen } from '../features/inventory/InventoryProductEditorScreen';
import { InventoryProductsScreen } from '../features/inventory/InventoryProductsScreen';
import { InventorySalesPeriodsScreen } from '../features/inventory/InventorySalesPeriodsScreen';
import { InventorySalesScreen } from '../features/inventory/InventorySalesScreen';
import type {
  InventorySaleSummary,
  InventorySalesPeriodOption,
} from '../features/inventory/partsTypes';
import type {
  InventoryAuditLogEntry,
  InventoryOption,
  InventoryProduct,
  InventorySalesPeriod,
  InventoryStockHistoryEntry,
} from '../features/inventory/types';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const SCOPE = 'u-1:ws-1';

const sampleCategories: readonly InventoryOption[] = [
  { id: 'icat-1', name: 'Coffee Beans' },
  { id: 'icat-2', name: 'Brewing Gear' },
  { id: 'icat-3', name: 'Packaging' },
];

const sampleOwners: readonly InventoryOption[] = [
  { id: 'iown-1', name: 'An Le' },
  { id: 'iown-2', name: 'Minh Tran' },
];

const sampleManufacturers: readonly InventoryOption[] = [
  { id: 'imfg-1', name: 'Highland Roasters' },
  { id: 'imfg-2', name: 'Kinto Workshop' },
];

const sampleFinanceCategories: readonly InventoryOption[] = [
  { id: 'fcat-1', name: 'Retail Sales' },
  { id: 'fcat-2', name: 'Wholesale' },
];

const sampleWarehouses: readonly InventoryOption[] = [
  { id: 'wh-1', name: 'Central Hub' },
  { id: 'wh-2', name: 'East Annex' },
];

const sampleUnits: readonly InventoryOption[] = [
  { id: 'unit-1', name: 'Bag 250g' },
  { id: 'unit-2', name: 'Box' },
  { id: 'unit-3', name: 'Pack' },
];

const sampleProducts: readonly InventoryProduct[] = [
  {
    id: 'prod-1',
    name: 'House Roast Beans',
    description: 'Washed arabica medium roast for filter and espresso.',
    usage: 'Store sealed in a dry shelf.',
    archived: false,
    categoryId: 'icat-1',
    categoryName: 'Coffee Beans',
    manufacturerId: 'imfg-1',
    manufacturerName: 'Highland Roasters',
    ownerId: 'iown-1',
    ownerName: 'An Le',
    financeCategoryId: 'fcat-1',
    financeCategoryName: 'Retail Sales',
    stockRows: [
      {
        id: 'sr-1',
        warehouseId: 'wh-1',
        warehouseName: 'Central Hub',
        unitId: 'unit-1',
        unitName: 'Bag 250g',
        amount: 6,
        minAmount: 10,
        price: 18,
      },
      {
        id: 'sr-2',
        warehouseId: 'wh-2',
        warehouseName: 'East Annex',
        unitId: 'unit-1',
        unitName: 'Bag 250g',
        amount: 24,
        minAmount: 8,
        price: 18,
      },
    ],
  },
  {
    id: 'prod-2',
    name: 'Ceramic Pour-Over Dripper',
    description: 'Ribbed ceramic dripper for size 02 paper filters.',
    usage: 'Hand wash or dishwasher top rack.',
    archived: false,
    categoryId: 'icat-2',
    categoryName: 'Brewing Gear',
    manufacturerId: 'imfg-2',
    manufacturerName: 'Kinto Workshop',
    ownerId: 'iown-2',
    ownerName: 'Minh Tran',
    financeCategoryId: 'fcat-1',
    financeCategoryName: 'Retail Sales',
    stockRows: [
      {
        id: 'sr-3',
        warehouseId: 'wh-1',
        warehouseName: 'Central Hub',
        unitId: 'unit-2',
        unitName: 'Box',
        amount: 3,
        minAmount: 5,
        price: 28,
      },
    ],
  },
  {
    id: 'prod-3',
    name: 'Paper Filters 02',
    description: 'Unbleached 100-count filter pack.',
    archived: false,
    categoryId: 'icat-3',
    categoryName: 'Packaging',
    ownerId: 'iown-1',
    ownerName: 'An Le',
    stockRows: [
      {
        id: 'sr-4',
        warehouseId: 'wh-1',
        warehouseName: 'Central Hub',
        unitId: 'unit-3',
        unitName: 'Pack',
        amount: null,
        minAmount: null,
        price: 7.5,
      },
    ],
  },
];

const sampleStockHistory: readonly InventoryStockHistoryEntry[] = [
  {
    id: 'sh-1',
    delta: -4,
    resultingAmount: 6,
    warehouseName: 'Central Hub',
    unitName: 'Bag 250g',
    actorName: 'An Le',
    occurredAt: '2026-12-26T08:15:00Z',
  },
  {
    id: 'sh-2',
    delta: 10,
    resultingAmount: 10,
    warehouseName: 'Central Hub',
    unitName: 'Bag 250g',
    actorName: 'Minh Tran',
    occurredAt: '2026-12-24T10:30:00Z',
  },
];

const sampleSalesPeriodOptions: readonly InventorySalesPeriodOption[] = [
  {
    id: 'sp-1',
    name: 'Winter Holiday 2026',
    saleCount: 18,
    archived: false,
    pricingMode: 'scheduled',
  },
  {
    id: 'sp-2',
    name: 'Autumn Pop-Up',
    saleCount: 9,
    archived: true,
    pricingMode: 'legacy',
  },
];

const sampleSales: readonly InventorySaleSummary[] = [
  {
    id: 'sale-1',
    notice: 'Morning counter order #104',
    paidAmount: '54.00',
    itemsCount: 3,
    totalQuantity: 3,
    owners: ['An Le'],
    source: 'finance_invoice',
    createdAt: '2026-12-26T08:15:00Z',
    completedAt: '2026-12-26T08:16:00Z',
    walletName: 'Main Register',
    categoryName: 'Retail Sales',
    customerName: 'Linh Pham',
    creatorName: 'An Le',
    currency: 'USD',
    period: {
      id: 'sp-1',
      name: 'Winter Holiday 2026',
      pricingMode: 'scheduled',
    },
  },
  {
    id: 'sale-2',
    notice: 'Brewing starter bundle #103',
    paidAmount: '46.00',
    itemsCount: 2,
    totalQuantity: 2,
    owners: ['Minh Tran'],
    source: 'checkout_session',
    createdAt: '2026-12-25T15:40:00Z',
    completedAt: '2026-12-25T15:42:00Z',
    walletName: 'Card Terminal',
    categoryName: 'Retail Sales',
    customerName: 'Khoa Nguyen',
    creatorName: 'Minh Tran',
    currency: 'USD',
    period: {
      id: 'sp-1',
      name: 'Winter Holiday 2026',
      pricingMode: 'scheduled',
    },
  },
  {
    id: 'sale-3',
    notice: 'Office pantry refill #102',
    paidAmount: '90.00',
    itemsCount: 1,
    totalQuantity: 5,
    owners: ['An Le'],
    source: 'finance_invoice',
    createdAt: '2026-12-24T11:20:00Z',
    completedAt: '2026-12-24T11:20:00Z',
    walletName: 'Bank Account',
    categoryName: 'Wholesale',
    customerName: 'North Studio',
    creatorName: 'An Le',
    currency: 'USD',
  },
];

const sampleSalesPeriods: readonly InventorySalesPeriod[] = [
  {
    id: 'sp-1',
    name: 'Winter Holiday 2026',
    description: 'December gift sets and seasonal roast pricing.',
    startsAt: '2026-12-01T00:00:00Z',
    endsAt: '2026-12-31T23:59:59Z',
    archived: false,
    productScope: 'all',
    productIds: [],
  },
  {
    id: 'sp-2',
    name: 'Brewing Gear Promo',
    description: 'Selected drippers and filter packs.',
    startsAt: '2026-11-15T00:00:00Z',
    endsAt: '2026-12-15T23:59:59Z',
    archived: false,
    productScope: 'allowlist',
    productIds: ['prod-2', 'prod-3'],
  },
  {
    id: 'sp-3',
    name: 'Autumn Pop-Up',
    description: 'Completed weekend event.',
    startsAt: '2026-10-10T00:00:00Z',
    endsAt: '2026-10-12T23:59:59Z',
    archived: true,
    productScope: 'all',
    productIds: [],
  },
];

const sampleAuditLogs: readonly InventoryAuditLogEntry[] = [
  {
    id: 'aud-1',
    eventKind: 'sale_created',
    summary: 'Recorded sale #104 (3 items)',
    entityLabel: 'Sale #104',
    actorDisplayName: 'An Le',
    occurredAt: '2026-12-26T08:15:00Z',
    changedFields: ['stock', 'paid_amount'],
    before: { stock: '10', paid_amount: '0' },
    after: { stock: '6', paid_amount: '54.00' },
  },
  {
    id: 'aud-2',
    eventKind: 'updated',
    summary: 'Updated Ceramic Pour-Over Dripper price',
    entityLabel: 'Ceramic Pour-Over Dripper',
    actorDisplayName: 'Minh Tran',
    occurredAt: '2026-12-25T14:00:00Z',
    changedFields: ['price'],
    before: { price: '26' },
    after: { price: '28' },
  },
  {
    id: 'aud-3',
    eventKind: 'created',
    summary: 'Added Paper Filters 02',
    entityLabel: 'Paper Filters 02',
    actorDisplayName: 'An Le',
    occurredAt: '2026-12-23T09:30:00Z',
    changedFields: ['name', 'category'],
    before: {},
    after: { name: 'Paper Filters 02', category: 'Packaging' },
  },
];

const sampleProductOptions: readonly InventoryOption[] = sampleProducts.map(
  (p) => ({ id: p.id, name: p.name })
);

export function buildScreensB2(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'InventoryOverviewScreen',
      element: (
        <InventoryOverviewScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          stockHealth={{
            status: 'ready',
            asOfUtc: '2026-12-26T08:30:00Z',
            activeProducts: 18,
            lowStockRows: 2,
            outOfStockRows: 0,
            unconfiguredProducts: 1,
            unlimitedRows: 3,
          }}
          pendingOfflineCount={0}
          lowStockProducts={sampleProducts.slice(0, 2)}
          canAdjustStock
          onRefresh={noop}
          onOpenProducts={noop}
          onOpenManage={noop}
          onOpenAuditLogs={noop}
          onSelectProduct={noop}
          onAdjustStock={noop}
          onOpenPendingChanges={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryProductsScreen',
      element: (
        <InventoryProductsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          products={sampleProducts}
          categories={sampleCategories}
          warehouses={sampleWarehouses}
          searchQuery=""
          onSearchChange={noop}
          statusFilter="active"
          categoryId={null}
          warehouseId={null}
          stockFilter="any"
          sortBy="newest"
          onFiltersChange={noop}
          canViewStock
          canManageCatalog
          hasMore={false}
          onRefresh={noop}
          onLoadMore={noop}
          onSelectProduct={noop}
          onCreateProduct={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryProductDetailScreen',
      element: (
        <InventoryProductDetailScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          workspaceCurrency="USD"
          product={sampleProducts[0] ?? null}
          history={sampleStockHistory}
          hasMoreHistory={false}
          canManageCatalog
          canViewStock
          canReadStockDetail
          canAdjustStock
          onEdit={noop}
          onAdjustStock={noop}
          onDelete={noop}
          onLoadMoreHistory={noop}
          onRetryHistory={noop}
          onRefresh={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryProductEditorScreen',
      element: (
        <InventoryProductEditorScreen
          status="ready"
          locale={locale}
          currency="USD"
          scopeKey={SCOPE}
          stockFirst={false}
          canManage
          canAdjustStock
          initialProduct={sampleProducts[0] ?? null}
          categories={sampleCategories}
          owners={sampleOwners}
          manufacturers={sampleManufacturers}
          financeCategories={sampleFinanceCategories}
          warehouses={sampleWarehouses}
          units={sampleUnits}
          onSaveProduct={noop}
          onSaveStockOnly={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryProductEditorScreen (adjust stock)',
      element: (
        <InventoryProductEditorScreen
          status="ready"
          locale={locale}
          currency="USD"
          scopeKey={SCOPE}
          stockFirst
          canManage
          canAdjustStock
          initialProduct={sampleProducts[0] ?? null}
          categories={sampleCategories}
          owners={sampleOwners}
          manufacturers={sampleManufacturers}
          financeCategories={sampleFinanceCategories}
          warehouses={sampleWarehouses}
          units={sampleUnits}
          onSaveProduct={noop}
          onSaveStockOnly={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryManageScreen',
      element: (
        <InventoryManageScreen
          status="ready"
          locale={locale}
          scopeKey={SCOPE}
          section={null}
          canManageSetup
          onRefresh={noop}
          onSelectSection={noop}
          onOpenSalesPeriods={noop}
          onOpenAuditLogs={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryManageScreen (warehouses)',
      element: (
        <InventoryManageScreen
          status="ready"
          locale={locale}
          scopeKey={SCOPE}
          section="warehouses"
          items={sampleWarehouses}
          canManageSetup
          onRefresh={noop}
          onSaveItem={noop}
          onDeleteItem={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventorySalesScreen',
      element: (
        <InventorySalesScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          showAmounts
          onToggleShowAmounts={noop}
          sales={sampleSales}
          salesPeriods={sampleSalesPeriodOptions}
          periodsAvailable
          selectedPeriodId={null}
          onSelectPeriod={noop}
          canViewSales
          canCreateSales
          canUpdateSales
          canDeleteSales
          hasMore={false}
          onRefresh={noop}
          onLoadMore={noop}
          onRetry={noop}
          onBack={noop}
          onOpenCheckout={noop}
          onSelectSale={noop}
          onCloseSaleDetail={noop}
          onEditSale={noop}
          onDeleteSale={noop}
        />
      ),
    },
    {
      name: 'InventorySalesPeriodsScreen',
      element: (
        <InventorySalesPeriodsScreen
          status="ready"
          locale={locale}
          scopeKey={SCOPE}
          periods={sampleSalesPeriods}
          products={sampleProductOptions}
          canCreateSales
          canUpdateSales
          onRefresh={noop}
          onSavePeriod={noop}
          onToggleArchive={noop}
          onPickDate={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'InventoryAuditLogsScreen',
      element: (
        <InventoryAuditLogsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          entries={sampleAuditLogs}
          totalCount={sampleAuditLogs.length}
          hasMore={false}
          onRefresh={noop}
          onLoadMore={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
