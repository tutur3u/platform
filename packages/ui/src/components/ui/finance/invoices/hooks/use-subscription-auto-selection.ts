import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { hasInvalidSubscriptionLinks } from '../subscription-admission';
import type {
  Product,
  ProductInventory,
  SelectedProductItem,
  UserGroupProducts,
} from '../types';
import type { SubscriptionCoverageInvoice, UserGroup } from '../utils';
import {
  getBillableQuantityMapForGroupsRange,
  getEffectiveDays,
  getTotalSessionsForGroups,
} from '../utils';

interface UseSubscriptionAutoSelectionProps {
  enabled?: boolean;
  /** Classes, marks, lessons and older invoices are loaded. */
  dataReady: boolean;
  selectedGroupIds: string[];
  selectedMonth: string;
  /** The number in the link, shown only until the data is loaded. */
  prefillAmount?: number | null;
  groupProducts: UserGroupProducts[];
  products: Product[];
  userGroups: UserGroup[];
  /** Undefined until the workspace's setting is known. */
  useAttendanceBased: boolean | undefined;
  userAttendance: { status: string; date: string; group_id?: string }[];
  latestSubscriptionInvoices: SubscriptionCoverageInvoice[];
  onSelectedProductsChange: Dispatch<SetStateAction<SelectedProductItem[]>>;
  prepaidMonthCount?: number;
  workspaceTimezone?: string | null;
}

export type UseSubscriptionAutoSelectionResult = { blocked: boolean };

const buildAutoSelectedProductsForGroup = (
  groupLinked: UserGroupProducts[],
  allProducts: Product[],
  attendanceDays: number,
  groupAttendanceDaysMap: Record<string, number> = {}
) => {
  let fallbackTriggered = false;
  const results: SelectedProductItem[] = [];

  for (const linkItem of groupLinked || []) {
    const productId = linkItem?.workspace_products?.id;
    if (!productId) continue;

    const groupId = linkItem.group_id;
    const itemAttendanceDays =
      groupId && groupAttendanceDaysMap[groupId] !== undefined
        ? groupAttendanceDaysMap[groupId]
        : attendanceDays;

    const desiredUnitId = linkItem.inventory_units?.id;
    if (!desiredUnitId) continue;
    const desiredWarehouseId = linkItem.warehouse_id;

    const product = allProducts.find((p) => p.id === productId);
    if (!product || !Array.isArray(product.inventory)) continue;

    const inventoriesByUnit = desiredUnitId
      ? product.inventory.filter((inv) => inv.unit_id === desiredUnitId)
      : product.inventory;

    if (!inventoriesByUnit.length) continue;

    let chosenInventory: ProductInventory | null = null;

    if (desiredWarehouseId) {
      chosenInventory =
        inventoriesByUnit.find(
          (inv) => inv.warehouse_id === desiredWarehouseId
        ) ||
        inventoriesByUnit.find(
          (inv) => inv.amount === null || (inv.amount && inv.amount > 0)
        ) ||
        inventoriesByUnit[0] ||
        null;
      if (
        !inventoriesByUnit.some(
          (inv) => inv.warehouse_id === desiredWarehouseId
        )
      ) {
        fallbackTriggered = true;
      }
    } else {
      chosenInventory =
        inventoriesByUnit.find(
          (inv) => inv.amount === null || (inv.amount && inv.amount > 0)
        ) ||
        inventoriesByUnit[0] ||
        null;
      fallbackTriggered = true;
    }

    if (!chosenInventory) continue;

    const finalQuantity =
      chosenInventory.amount === null
        ? itemAttendanceDays
        : Math.min(itemAttendanceDays, chosenInventory.amount);

    if (finalQuantity > 0) {
      results.push({
        product,
        inventory: chosenInventory,
        quantity: finalQuantity,
      } as SelectedProductItem);
    }
  }

  return { autoSelected: results, fallbackTriggered };
};

const areSelectedProductsEqual = (
  current: SelectedProductItem[],
  next: SelectedProductItem[]
) => {
  if (current.length !== next.length) return false;

  const toKey = (item: SelectedProductItem) =>
    `${item.product.id}|${item.inventory.unit_id}|${item.inventory.warehouse_id}|${item.inventory.price}|${item.inventory.amount}|${item.quantity}`;

  const buildCounts = (items: SelectedProductItem[]) => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const key = toKey(item);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  };

  const currentCounts = buildCounts(current);
  const nextCounts = buildCounts(next);

  if (currentCounts.size !== nextCounts.size) return false;

  for (const [key, count] of currentCounts) {
    if (nextCounts.get(key) !== count) return false;
  }

  return true;
};

const computeGroupAttendanceDaysMap = (
  selectedGroupIds: string[],
  userGroups: UserGroup[],
  latestSubscriptionInvoices: SubscriptionCoverageInvoice[],
  selectedMonth: string,
  userAttendance: { status: string; date: string; group_id?: string }[],
  useAttendanceBased: boolean,
  prepaidMonthCount = 1,
  workspaceTimezone?: string | null
) => {
  return getBillableQuantityMapForGroupsRange({
    groupIds: selectedGroupIds,
    latestInvoices: latestSubscriptionInvoices,
    prepaidMonthCount,
    selectedMonth,
    workspaceTimezone,
    useAttendanceBased,
    userAttendance,
    userGroups,
  });
};

const sumQuantityMap = (quantityMap: Record<string, number>) =>
  Object.values(quantityMap).reduce((total, value) => total + value, 0);

const computeFallbackAttendanceDays = ({
  groupAttendanceDaysMap,
  latestSubscriptionInvoices,
  prepaidMonthCount,
  selectedGroupIds,
  selectedMonth,
  useAttendanceBased,
  userAttendance,
  userGroups,
}: {
  groupAttendanceDaysMap: Record<string, number>;
  latestSubscriptionInvoices: SubscriptionCoverageInvoice[];
  prepaidMonthCount: number;
  selectedGroupIds: string[];
  selectedMonth: string;
  useAttendanceBased: boolean;
  userAttendance: { status: string; date: string; group_id?: string }[];
  userGroups: UserGroup[];
}): number => {
  const mappedQuantity = sumQuantityMap(groupAttendanceDaysMap);
  if (mappedQuantity > 0 || prepaidMonthCount > 1) {
    return mappedQuantity;
  }

  const totalSessions = getTotalSessionsForGroups(
    userGroups,
    selectedGroupIds,
    selectedMonth,
    latestSubscriptionInvoices
  );

  return getEffectiveDays(userAttendance, totalSessions, useAttendanceBased);
};

export function useSubscriptionAutoSelection({
  enabled = true,
  dataReady: formDataReady,
  selectedGroupIds,
  selectedMonth,
  prefillAmount,
  groupProducts,
  products,
  userGroups,
  useAttendanceBased: billingMode,
  userAttendance,
  latestSubscriptionInvoices,
  onSelectedProductsChange,
  prepaidMonthCount = 1,
  workspaceTimezone,
}: UseSubscriptionAutoSelectionProps): UseSubscriptionAutoSelectionResult {
  const t = useTranslations();
  const useAttendanceBased = billingMode ?? true;
  const dataReady = formDataReady && billingMode !== undefined;
  const blocked = hasInvalidSubscriptionLinks(groupProducts, products);
  const previousGroupIdRef = useRef<string>('');
  const fallbackToastShownRef = useRef<boolean>(false);
  const prefillDoneRef = useRef<boolean>(false);
  const placeholderRef = useRef<{
    items: SelectedProductItem[];
    selection: string;
  } | null>(null);
  const selectedGroupIdsKey = useMemo(
    () => [...selectedGroupIds].sort().join(','),
    [selectedGroupIds]
  );
  const sortedSelectedGroupIds = useMemo(
    () => (selectedGroupIdsKey ? selectedGroupIdsKey.split(',') : []),
    [selectedGroupIdsKey]
  );
  const groupAttendanceDaysMap = useMemo(
    () =>
      computeGroupAttendanceDaysMap(
        sortedSelectedGroupIds,
        userGroups,
        latestSubscriptionInvoices,
        selectedMonth,
        userAttendance,
        useAttendanceBased,
        prepaidMonthCount,
        workspaceTimezone
      ),
    [
      sortedSelectedGroupIds,
      userGroups,
      latestSubscriptionInvoices,
      selectedMonth,
      userAttendance,
      useAttendanceBased,
      prepaidMonthCount,
      workspaceTimezone,
    ]
  );

  const updateSelectedProducts = useCallback(
    (
      attendanceDays: number,
      groupAttendanceDaysMap: Record<string, number>,
      placeholder?: SelectedProductItem[]
    ) => {
      const { autoSelected, fallbackTriggered } =
        buildAutoSelectedProductsForGroup(
          groupProducts,
          products,
          attendanceDays,
          groupAttendanceDaysMap
        );

      onSelectedProductsChange((prev) => {
        // Someone already changed the placeholder by hand, so their choice stays.
        if (placeholder && !areSelectedProductsEqual(prev, placeholder)) {
          return prev;
        }
        return areSelectedProductsEqual(prev, autoSelected)
          ? prev
          : autoSelected;
      });

      if (fallbackTriggered && !fallbackToastShownRef.current) {
        toast(
          t('ws-invoices.inventory_fallback_used', {
            default:
              'Some items used fallback warehouses due to missing preference.',
          })
        );
        fallbackToastShownRef.current = true;
      }

      return autoSelected;
    },
    [groupProducts, products, t, onSelectedProductsChange]
  );

  useEffect(() => {
    // Another student or class: the link's number was for the first one.
    if (placeholderRef.current && sortedSelectedGroupIds.length === 0) {
      placeholderRef.current = null;
      prefillDoneRef.current = true;
    }
    if (
      !enabled ||
      blocked ||
      sortedSelectedGroupIds.length === 0 ||
      groupProducts.length === 0
    ) {
      return;
    }

    const currentGroupIdsKey = sortedSelectedGroupIds.join(',');
    const isGroupChanged = previousGroupIdRef.current !== currentGroupIdsKey;
    previousGroupIdRef.current = currentGroupIdsKey;

    if (isGroupChanged) fallbackToastShownRef.current = false;

    const selection = `${currentGroupIdsKey}|${selectedMonth}|${prepaidMonthCount}`;
    if (
      placeholderRef.current &&
      placeholderRef.current.selection !== selection
    ) {
      placeholderRef.current = null;
      prefillDoneRef.current = true;
    }
    if (dataReady) prefillDoneRef.current = true;

    const placeholder = placeholderRef.current?.items;
    const shouldUsePrefill =
      prepaidMonthCount === 1 &&
      prefillAmount != null &&
      !prefillDoneRef.current;
    const attendanceDays = shouldUsePrefill
      ? prefillAmount
      : computeFallbackAttendanceDays({
          groupAttendanceDaysMap,
          latestSubscriptionInvoices,
          prepaidMonthCount,
          selectedGroupIds: sortedSelectedGroupIds,
          selectedMonth,
          useAttendanceBased,
          userAttendance,
          userGroups,
        });

    const items = updateSelectedProducts(
      attendanceDays,
      shouldUsePrefill ? {} : groupAttendanceDaysMap,
      placeholder
    );
    placeholderRef.current = shouldUsePrefill ? { items, selection } : null;
  }, [
    enabled,
    dataReady,
    blocked,
    sortedSelectedGroupIds,
    selectedMonth,
    prefillAmount,
    userAttendance,
    groupProducts,
    userGroups,
    useAttendanceBased,
    latestSubscriptionInvoices,
    updateSelectedProducts,
    groupAttendanceDaysMap,
    prepaidMonthCount,
  ]);
  return { blocked };
}
