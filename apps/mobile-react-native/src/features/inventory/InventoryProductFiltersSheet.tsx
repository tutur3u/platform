import React, { useMemo } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Select, Sheet, useTheme, type SelectOption } from '../../ui';
import type {
  InventoryOption,
  InventoryProductSort,
  InventoryProductStatusFilter,
  InventoryStockFilter,
} from './types';

export interface InventoryProductsFiltersValue {
  statusFilter: InventoryProductStatusFilter;
  categoryId: string | null;
  warehouseId: string | null;
  stockFilter: InventoryStockFilter;
  sortBy: InventoryProductSort;
}

export interface InventoryProductFiltersSheetProps {
  visible: boolean;
  locale?: Locale;
  value: InventoryProductsFiltersValue;
  categories: readonly InventoryOption[];
  warehouses: readonly InventoryOption[];
  onChange: (next: InventoryProductsFiltersValue) => void;
  onClose: () => void;
}

export function InventoryProductFiltersSheet({
  visible,
  locale = 'en',
  value,
  categories,
  warehouses,
  onChange,
  onClose,
}: InventoryProductFiltersSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const statusOptions = useMemo<
    readonly SelectOption<InventoryProductStatusFilter>[]
  >(
    () => [
      { value: 'active', label: m.commonActive },
      { value: 'archived', label: m.commonArchived },
      { value: 'all', label: m.commonAll },
    ],
    [m.commonActive, m.commonAll, m.commonArchived]
  );

  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.inventoryFilterAllCategories },
      ...categories.map((c) => ({ value: c.id, label: c.name })),
    ],
    [categories, m.inventoryFilterAllCategories]
  );

  const warehouseOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.inventoryFilterAllWarehouses },
      ...warehouses.map((w) => ({ value: w.id, label: w.name })),
    ],
    [m.inventoryFilterAllWarehouses, warehouses]
  );

  const stockOptions = useMemo<readonly SelectOption<InventoryStockFilter>[]>(
    () => [
      { value: 'any', label: m.inventoryFilterAnyStock },
      { value: 'low', label: m.inventoryFilterLowStock },
      { value: 'out', label: m.inventoryStockOut },
      { value: 'unlimited', label: m.inventoryStockUnlimited },
    ],
    [
      m.inventoryFilterAnyStock,
      m.inventoryFilterLowStock,
      m.inventoryStockOut,
      m.inventoryStockUnlimited,
    ]
  );

  const sortOptions = useMemo<readonly SelectOption<InventoryProductSort>[]>(
    () => [
      { value: 'newest', label: m.inventorySortNewest },
      { value: 'oldest', label: m.inventorySortOldest },
      { value: 'nameAsc', label: m.inventorySortNameAsc },
      { value: 'nameDesc', label: m.inventorySortNameDesc },
    ],
    [
      m.inventorySortNameAsc,
      m.inventorySortNameDesc,
      m.inventorySortNewest,
      m.inventorySortOldest,
    ]
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.commonFilters}
      closeLabel={m.commonClose}
      testID="inventory-products-filter-sheet"
      footer={
        <Button
          label={m.inventoryFiltersClear}
          variant="outline"
          fullWidth
          onPress={() => {
            onChange({
              statusFilter: 'active',
              categoryId: null,
              warehouseId: null,
              stockFilter: 'any',
              sortBy: 'newest',
            });
            onClose();
          }}
          testID="inventory-products-clear-filters"
        />
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        <Select<InventoryProductStatusFilter>
          label={m.storefrontStatus}
          value={value.statusFilter}
          options={statusOptions}
          placeholder={m.storefrontStatus}
          closeLabel={m.commonClose}
          onChange={(next) => onChange({ ...value, statusFilter: next })}
          testID="inventory-filter-status"
        />
        <Select<string>
          label={m.inventoryFilterCategory}
          value={value.categoryId ?? ''}
          options={categoryOptions}
          placeholder={m.inventoryFilterAllCategories}
          closeLabel={m.commonClose}
          onChange={(next) => onChange({ ...value, categoryId: next || null })}
          testID="inventory-filter-category"
        />
        <Select<string>
          label={m.inventoryFilterWarehouse}
          value={value.warehouseId ?? ''}
          options={warehouseOptions}
          placeholder={m.inventoryFilterAllWarehouses}
          closeLabel={m.commonClose}
          onChange={(next) => onChange({ ...value, warehouseId: next || null })}
          testID="inventory-filter-warehouse"
        />
        <Select<InventoryStockFilter>
          label={m.inventoryFilterStock}
          value={value.stockFilter}
          options={stockOptions}
          placeholder={m.inventoryFilterAnyStock}
          closeLabel={m.commonClose}
          onChange={(next) => onChange({ ...value, stockFilter: next })}
          testID="inventory-filter-stock"
        />
        <Select<InventoryProductSort>
          label={m.inventorySortTitle}
          value={value.sortBy}
          options={sortOptions}
          placeholder={m.inventorySortTitle}
          closeLabel={m.commonClose}
          onChange={(next) => onChange({ ...value, sortBy: next })}
          testID="inventory-filter-sort"
        />
      </View>
    </Sheet>
  );
}
