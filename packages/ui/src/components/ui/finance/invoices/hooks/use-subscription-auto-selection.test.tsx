import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { listMultiGroupProductsWithInternalApi } from '../internal-api';
import type { Product, SelectedProductItem, UserGroupProducts } from '../types';
import type { UserGroup } from '../utils';
import { useSubscriptionAutoSelection } from './use-subscription-auto-selection';

const api = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('@tuturuuu/internal-api/client', () => ({
  encodePathSegment: encodeURIComponent,
  getInternalApiClient: () => ({ json: api.json }),
}));

const translate = (key: string) => key;
vi.mock('next-intl', () => ({ useTranslations: () => translate }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: vi.fn() }));

const inventory = {
  unit_id: 'unit',
  warehouse_id: 'warehouse',
  amount: null,
  min_amount: 0,
  price: 100,
  unit_name: 'Session',
  warehouse_name: 'Main',
};
const products: Product[] = [
  {
    id: 'tuition',
    name: 'Tuition',
    manufacturer: null,
    description: null,
    usage: null,
    category: null,
    category_id: 'cat',
    ws_id: 'ws',
    created_at: null,
    inventory: [inventory],
  },
];
const groupProducts: UserGroupProducts[] = [
  {
    group_id: 'class-a',
    workspace_products: {
      id: 'tuition',
      name: 'Tuition',
      product_categories: { name: null },
    },
    inventory_units: { id: 'unit', name: 'Session' },
    warehouse_id: 'warehouse',
  },
];
const userGroups: UserGroup[] = [
  {
    workspace_user_groups: {
      id: 'class-a',
      name: 'Class A',
      starting_date: '2026-01-01',
      ending_date: null,
      sessions: ['2026-01-05', '2026-01-12'],
    } as NonNullable<UserGroup['workspace_user_groups']>,
  },
];
const baseProps = {
  enabled: true,
  dataReady: true,
  selectedGroupIds: ['class-a'],
  selectedMonth: '2026-01',
  groupProducts,
  products,
  userGroups,
  useAttendanceBased: false,
  userAttendance: [],
  latestSubscriptionInvoices: [],
};

type Props = Omit<
  Parameters<typeof useSubscriptionAutoSelection>[0],
  'onSelectedProductsChange'
>;
function useEditableSelection(props: Props) {
  const [selected, setSelected] = useState<SelectedProductItem[]>([]);
  useSubscriptionAutoSelection({
    ...props,
    onSelectedProductsChange: setSelected,
  });
  return [selected, setSelected] as const;
}
const useSelection = (props: Props) => useEditableSelection(props)[0];

describe('subscription selection reflects current billable sessions', () => {
  it('clears prior charges when switching to a month with no sessions', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: baseProps as Props,
    });
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
    rerender({ ...baseProps, selectedMonth: '2026-02' });
    expect(result.current).toEqual([]);
  });

  it('clears prior charges after payment coverage makes the month fully paid', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: baseProps as Props,
    });
    expect(result.current).toHaveLength(1);
    rerender({
      ...baseProps,
      latestSubscriptionInvoices: [
        { group_id: 'class-a', valid_until: '2026-02-01' },
      ],
    });
    expect(result.current).toEqual([]);
  });

  it('keeps charges for an earlier gap when a later month was explicitly paid', () => {
    const { result } = renderHook(useSelection, {
      initialProps: {
        ...baseProps,
        latestSubscriptionInvoices: [
          {
            group_id: 'class-a',
            valid_until: '2026-03-01',
            covered_months: ['2026-02-01'],
          },
        ],
      } as Props,
    });
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
  });

  it('clears charges for an explicitly paid month without relying on expiry', () => {
    const { result } = renderHook(useSelection, {
      initialProps: {
        ...baseProps,
        latestSubscriptionInvoices: [
          { group_id: 'class-a', covered_months: ['2026-01-01'] },
        ],
      } as Props,
    });
    expect(result.current).toEqual([]);
  });

  it('clears charges when linked inventory becomes unavailable', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: baseProps as Props,
    });
    expect(result.current).toHaveLength(1);
    rerender({
      ...baseProps,
      products: [{ ...products[0]!, inventory: [{ ...inventory, amount: 0 }] }],
    });
    expect(result.current).toEqual([]);
  });

  it('repopulates charges when switching back to a billable month', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: { ...baseProps, selectedMonth: '2026-02' } as Props,
    });
    expect(result.current).toEqual([]);
    rerender(baseProps);
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
  });
});

describe('subscription class and inventory updates', () => {
  it('updates the selected price when inventory pricing refreshes', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: baseProps as Props,
    });
    expect(result.current[0]?.inventory.price).toBe(100);
    rerender({
      ...baseProps,
      products: [
        { ...products[0]!, inventory: [{ ...inventory, price: 150 }] },
      ],
    });
    expect(result.current[0]?.inventory.price).toBe(150);
  });

  it('keeps the unpaid class when another selected class is covered', () => {
    const otherGroup = {
      workspace_user_groups: {
        ...userGroups[0]!.workspace_user_groups!,
        id: 'class-b',
      },
    };
    const props: Props = {
      ...baseProps,
      selectedGroupIds: ['class-a', 'class-b'],
      userGroups: [...userGroups, otherGroup],
      groupProducts: [
        ...groupProducts,
        { ...groupProducts[0]!, group_id: 'class-b' },
      ],
    };
    const { result, rerender } = renderHook(useSelection, {
      initialProps: props,
    });
    expect(result.current.map((row) => row.quantity)).toEqual([2, 2]);
    rerender({
      ...props,
      latestSubscriptionInvoices: [
        { group_id: 'class-a', valid_until: '2026-02-01' },
      ],
    });
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
  });

  it('counts only present and late attendance in attendance-based billing', () => {
    const props: Props = {
      ...baseProps,
      useAttendanceBased: true,
      userAttendance: [
        { group_id: 'class-a', date: '2026-01-05', status: 'PRESENT' },
        { group_id: 'class-a', date: '2026-01-12', status: 'LATE' },
        { group_id: 'class-a', date: '2026-01-19', status: 'ABSENT' },
        { group_id: 'class-b', date: '2026-01-05', status: 'PRESENT' },
      ],
    };
    const { result, rerender } = renderHook(useSelection, {
      initialProps: props,
    });
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
    rerender({ ...props, userAttendance: [] });
    expect(result.current).toEqual([]);
  });

  it('respects finite stock and updates when stock recovers', () => {
    const props: Props = {
      ...baseProps,
      products: [{ ...products[0]!, inventory: [{ ...inventory, amount: 1 }] }],
    };
    const { result, rerender } = renderHook(useSelection, {
      initialProps: props,
    });
    expect(result.current.map((row) => row.quantity)).toEqual([1]);
    rerender(baseProps);
    expect(result.current.map((row) => row.quantity)).toEqual([2]);
  });

  it('does not populate selection while auto-selection is disabled', () => {
    const { result } = renderHook(useSelection, {
      initialProps: { ...baseProps, enabled: false },
    });
    expect(result.current).toEqual([]);
  });
});

describe('prefilled subscription quantities', () => {
  const loading: Props = {
    ...baseProps,
    dataReady: false,
    prefillAmount: 5,
    userGroups: [],
  };
  const loaded: Props = { ...baseProps, prefillAmount: 5 };
  const quantities = (rows: SelectedProductItem[]) =>
    rows.map((row) => row.quantity);

  it('shows the number from the link only until the billing data is loaded', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: loading,
    });
    expect(quantities(result.current)).toEqual([5]);
    rerender({ ...loading, products: [...products] });
    expect(quantities(result.current)).toEqual([5]);
    rerender(loaded);
    expect(quantities(result.current)).toEqual([2]);
    rerender(loading);
    expect(quantities(result.current)).not.toEqual([5]);
  });

  it.each([
    ['class products', { groupProducts: [] }],
    ['products', { products: [] }],
    ['marks and lessons', { dataReady: false, userGroups: [] }],
    ['workspace setting', { useAttendanceBased: undefined }],
  ])('gives the same number when the %s load last', (_, missing) => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: { ...loaded, ...missing } as Props,
    });
    rerender(loaded);
    expect(quantities(result.current)).toEqual([2]);
  });

  it('leaves out days an older invoice paid, whatever the link says', () => {
    const { result } = renderHook(useSelection, {
      initialProps: {
        ...loaded,
        latestSubscriptionInvoices: [
          { group_id: 'class-a', valid_until: '2026-01-10' },
        ],
      } as Props,
    });
    expect(quantities(result.current)).toEqual([1]);
  });

  it.each([
    ['before', loading, 5],
    ['after', loaded, 2],
  ])('keeps a quantity typed %s the data is loaded', (_, initial, shown) => {
    const { result, rerender } = renderHook(useEditableSelection, {
      initialProps: initial as Props,
    });
    expect(quantities(result.current[0])).toEqual([shown]);
    act(() =>
      result.current[1]((rows) => rows.map((row) => ({ ...row, quantity: 3 })))
    );
    rerender(loaded);
    expect(quantities(result.current[0])).toEqual([3]);
  });

  it('does not carry the number to another month or student', () => {
    const { result, rerender } = renderHook(useSelection, {
      initialProps: loading,
    });
    rerender({ ...loading, selectedMonth: '2026-02' });
    expect(result.current).toEqual([]);
    const other = renderHook(useSelection, { initialProps: loading });
    other.rerender({ ...loading, selectedGroupIds: [] });
    other.rerender(loading);
    expect(other.result.current).toEqual([]);
  });
});

describe('RPC-shaped linked inventory admission', () => {
  it('does not crash or choose an arbitrary unit for a mapped null inventory unit', async () => {
    // The scoped RPC uses a LEFT JOIN and explicitly returns null for a
    // missing inventory unit. Exercise the real internal-api mapping.
    api.json.mockResolvedValueOnce({
      items: [{ ...groupProducts[0], inventory_units: null }],
    });
    const mapped = await listMultiGroupProductsWithInternalApi('ws', [
      'class-a',
    ]);
    expect(mapped[0]?.inventory_units).toBeNull();
    const onSelectedProductsChange = vi.fn();
    expect(() =>
      renderHook(() =>
        useSubscriptionAutoSelection({
          ...baseProps,
          groupProducts: mapped,
          onSelectedProductsChange,
        })
      )
    ).not.toThrow();
    // A submission-blocking validation result is required; silently dropping
    // this charge or selecting an unrelated unit is not a safe correction.
    expect(onSelectedProductsChange).not.toHaveBeenCalled();
  });
});
