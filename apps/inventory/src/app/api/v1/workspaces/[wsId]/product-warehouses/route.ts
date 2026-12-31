import {
  parseInventoryApiListQuery,
  shouldReturnPaginatedInventoryList,
} from '@tuturuuu/inventory-core/api-list-query';
import { authorizeInventoryWorkspace } from '@tuturuuu/inventory-core/commerce/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MAX_NAME_LENGTH } from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fetchInventoryWarehouseList } from '@/lib/inventory-warehouse-list';

const WarehouseCreateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
});

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

export async function GET(req: Request, { params }: Params) {
  const { wsId: id } = await params;
  const shouldPaginate = shouldReturnPaginatedInventoryList(req);
  const parsedQuery = parseInventoryApiListQuery(req);

  if (!parsedQuery.success) {
    return NextResponse.json(
      { message: 'Invalid query parameters' },
      { status: 400 }
    );
  }

  const authorization = await authorizeInventoryWorkspace(req, id);
  if (!authorization.ok) return authorization.response;
  const { permissions, wsId } = authorization.value;
  const { containsPermission } = permissions;
  if (!containsPermission('view_inventory')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to view inventory' },
      { status: 403 }
    );
  }
  const admin = await createAdminClient();
  const { data, error, count } = await fetchInventoryWarehouseList(
    admin,
    wsId,
    {
      ...parsedQuery.data,
      paginate: shouldPaginate,
      orderByName: false,
    }
  );

  if (error) {
    console.error('Error fetching product warehouses', error);
    return NextResponse.json(
      { message: 'Error fetching product warehouses' },
      { status: 500 }
    );
  }

  if (shouldPaginate) {
    return NextResponse.json({ count: count ?? 0, data: data ?? [] });
  }

  return NextResponse.json(data);
}

export async function POST(req: Request, { params }: Params) {
  const { wsId: id } = await params;
  const authorization = await authorizeInventoryWorkspace(req, id);
  if (!authorization.ok) return authorization.response;
  const { permissions, wsId } = authorization.value;
  const { containsPermission } = permissions;
  if (!containsPermission('create_inventory')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to create warehouses' },
      { status: 403 }
    );
  }

  const parsed = WarehouseCreateSchema.safeParse(
    await req.json().catch(() => null)
  );
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request body', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const inventory = (await createAdminClient()).schema('private');

  const { error } = await inventory.from('inventory_warehouses').insert({
    name: parsed.data.name,
    ws_id: wsId,
  });

  if (error) {
    console.error('Error creating product warehouse', error);
    return NextResponse.json(
      { message: 'Internal server error' },
      { status: 500 }
    );
  }

  return NextResponse.json({ message: 'success' });
}
