import type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { NextResponse } from 'next/server';
import { validateInvoiceWallet } from '../invoice-wallet';

export async function validateSubscriptionReferences(
  sbAdmin: FinanceRouteContext['sbAdmin'],
  wsId: string,
  walletId: string,
  groupIds: string[],
  products: { unit_id: string; warehouse_id: string }[]
): Promise<NextResponse | { walletCurrency: string | null }> {
  const wallet = await validateInvoiceWallet({ sbAdmin, wsId, walletId });
  if (!wallet.ok)
    return NextResponse.json(
      { message: wallet.message },
      { status: wallet.status }
    );
  const { data, error } = await sbAdmin
    .from('workspace_user_groups')
    .select('id')
    .in('id', groupIds)
    .eq('ws_id', wsId);
  if (error)
    return NextResponse.json(
      { message: 'Failed to validate invoice groups' },
      { status: 500 }
    );
  if (
    new Set((data ?? []).map((group: { id: string }) => group.id)).size !==
    groupIds.length
  ) {
    return NextResponse.json(
      { message: 'Invalid invoice groups' },
      { status: 400 }
    );
  }
  const unitIds = [...new Set(products.map((product) => product.unit_id))];
  const warehouseIds = [
    ...new Set(products.map((product) => product.warehouse_id)),
  ];
  const inventory = sbAdmin.schema('private');
  const [units, warehouses] = await Promise.all([
    inventory
      .from('inventory_units')
      .select('id')
      .in('id', unitIds)
      .eq('ws_id', wsId),
    inventory
      .from('inventory_warehouses')
      .select('id')
      .in('id', warehouseIds)
      .eq('ws_id', wsId),
  ]);
  if (units.error || warehouses.error)
    return NextResponse.json(
      { message: 'Failed to validate sold products' },
      { status: 500 }
    );
  const foundUnits = new Set(units.data?.map((unit) => unit.id));
  const foundWarehouses = new Set(warehouses.data?.map(({ id }) => id));
  if (
    !unitIds.every((id) => foundUnits.has(id)) ||
    !warehouseIds.every((id) => foundWarehouses.has(id))
  )
    return NextResponse.json(
      { message: 'One or more units or warehouses are invalid' },
      { status: 400 }
    );
  return { walletCurrency: wallet.currency };
}
