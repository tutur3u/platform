import {
  canCreateInventorySales,
  canViewInventoryCatalog,
  canViewInventoryStock,
} from '@tuturuuu/inventory-core/permissions';
import { getInventoryCatalogProducts } from '@tuturuuu/inventory-core/product-rpc';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getUserGroupRoutePermissions } from '@tuturuuu/users-core/lib/user-groups/route-auth';
import { resolveUserGroupRouteWorkspaceId } from '@tuturuuu/users-core/lib/user-groups/route-helpers';
import { NextResponse } from 'next/server';

interface Params {
  params: Promise<{ wsId: string }>;
}

interface NamedOption {
  id: string;
  name: string | null;
}

interface InventoryProductLinkOption {
  inventory_units: NamedOption | null;
  inventory_warehouses: NamedOption | null;
  unit_id: string;
  warehouse_id: string;
}

const LINK_OPTIONS_PAGE_SIZE = 1000;
const LINK_OPTIONS_MAX_PAGES = 20;

async function fetchStructuralProductLinkOptions({
  admin,
  productIds,
  warehouses,
  wsId,
}: {
  admin: TypedSupabaseClient;
  productIds: Set<string>;
  warehouses: NamedOption[];
  wsId: string;
}): Promise<Map<string, InventoryProductLinkOption[]>> {
  const byProductId = new Map<string, InventoryProductLinkOption[]>();
  if (productIds.size === 0 || warehouses.length === 0) {
    return byProductId;
  }

  const inventory = admin.schema('private');
  const { data: unitRows, error: unitsError } = await inventory
    .from('inventory_units')
    .select('id, name')
    .eq('ws_id', wsId);

  if (unitsError) {
    throw unitsError;
  }

  const warehouseById = new Map<string, NamedOption>(
    warehouses.map((warehouse) => [
      warehouse.id,
      { id: warehouse.id, name: warehouse.name },
    ])
  );
  const unitById = new Map<string, NamedOption>(
    (unitRows ?? []).map((unit) => [
      unit.id,
      { id: unit.id, name: unit.name ?? null },
    ])
  );
  const warehouseIds = Array.from(warehouseById.keys());

  for (let page = 0; page < LINK_OPTIONS_MAX_PAGES; page += 1) {
    const from = page * LINK_OPTIONS_PAGE_SIZE;
    const to = from + LINK_OPTIONS_PAGE_SIZE - 1;
    const { data: linkRows, error: linksError } = await inventory
      .from('inventory_products')
      .select('product_id, unit_id, warehouse_id')
      .in('warehouse_id', warehouseIds)
      .order('product_id', { ascending: true })
      .order('warehouse_id', { ascending: true })
      .order('unit_id', { ascending: true })
      .range(from, to);

    if (linksError) {
      throw linksError;
    }

    const rows = linkRows ?? [];
    for (const row of rows) {
      if (!productIds.has(row.product_id)) continue;
      const list = byProductId.get(row.product_id) ?? [];
      list.push({
        inventory_units: unitById.get(row.unit_id) ?? null,
        inventory_warehouses: warehouseById.get(row.warehouse_id) ?? null,
        unit_id: row.unit_id,
        warehouse_id: row.warehouse_id,
      });
      byProductId.set(row.product_id, list);
    }

    if (rows.length < LINK_OPTIONS_PAGE_SIZE) {
      break;
    }
  }

  return byProductId;
}

export async function GET(request: Request, { params }: Params) {
  try {
    const { wsId: rawWsId } = await params;
    const permissions = await getUserGroupRoutePermissions(rawWsId, request);
    const canViewCatalog = permissions
      ? canViewInventoryCatalog(permissions)
      : false;
    const canLinkGroupProducts =
      permissions?.containsPermission('update_user_groups') ?? false;
    if (!permissions || (!canViewCatalog && !canLinkGroupProducts)) {
      return NextResponse.json({ message: 'Forbidden' }, { status: 403 });
    }

    const wsId = await resolveUserGroupRouteWorkspaceId(rawWsId, request);
    const includeStock =
      canViewCatalog &&
      (canViewInventoryStock(permissions) ||
        canCreateInventorySales(permissions));
    const admin = await createAdminClient({ noCookie: true });
    const [{ data }, warehousesResult] = await Promise.all([
      getInventoryCatalogProducts({
        includeStock,
        limit: 10_000,
        sbAdmin: admin,
        sortBy: 'name',
        sortOrder: 'asc',
        status: 'active',
        wsId,
      }),
      admin
        .schema('private')
        .from('inventory_warehouses')
        .select('id, name')
        .eq('ws_id', wsId)
        .order('name', { ascending: true }),
    ]);

    if (warehousesResult.error) {
      throw warehousesResult.error;
    }

    const warehouses: NamedOption[] = (warehousesResult.data ?? []).map(
      (warehouse) => ({
        id: warehouse.id,
        name: warehouse.name ?? null,
      })
    );

    const catalogProducts = data ?? [];
    const linkOptionsByProductId = includeStock
      ? null
      : await fetchStructuralProductLinkOptions({
          admin,
          productIds: new Set(
            catalogProducts
              .map((product) => product.id)
              .filter((id): id is string => typeof id === 'string')
          ),
          warehouses,
          wsId,
        });

    return NextResponse.json({
      data: catalogProducts.map((product) => {
        const normalized = product as typeof product & {
          inventory_manufacturers?: { name: string | null } | null;
          inventory_products?: unknown[] | null;
          product_stock_changes?: unknown[] | null;
        };

        if (!canViewCatalog) {
          return {
            category_id: normalized.category_id,
            description: normalized.description ?? null,
            id: normalized.id,
            inventory_products:
              linkOptionsByProductId?.get(normalized.id) ?? [],
            manufacturer: normalized.inventory_manufacturers?.name ?? null,
            name: normalized.name ?? null,
          };
        }

        if (!includeStock) {
          const {
            inventory_products: _inventoryProducts,
            product_stock_changes: _productStockChanges,
            ...catalogFields
          } = normalized;
          return {
            ...catalogFields,
            inventory_products:
              linkOptionsByProductId?.get(normalized.id) ?? [],
            manufacturer: normalized.inventory_manufacturers?.name ?? null,
          };
        }

        const { inventory_products: inventoryProducts, ...fields } = normalized;
        return {
          ...fields,
          inventory_products: inventoryProducts ?? [],
          manufacturer: normalized.inventory_manufacturers?.name ?? null,
        };
      }),
      warehouses,
    });
  } catch (error) {
    console.error('Error fetching product options', { error });
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }
}
