import { authorizeInventoryWorkspace } from '@tuturuuu/inventory-core/commerce/auth';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { MAX_NAME_LENGTH } from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { z } from 'zod';

// Installed phone apps delete through this address. It follows the same rules
// as the address the website uses.
export { DELETE } from '../../inventory/warehouses/[warehouseId]/route';

const WarehouseUpdateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
});

interface Params {
  params: Promise<{
    wsId: string;
    warehouseId: string;
  }>;
}

export async function PUT(req: Request, { params }: Params) {
  const { wsId: rawWsId, warehouseId: id } = await params;
  const authorization = await authorizeInventoryWorkspace(req, rawWsId);
  if (!authorization.ok) return authorization.response;
  const { permissions, wsId } = authorization.value;
  const { containsPermission } = permissions;
  if (!containsPermission('update_inventory')) {
    return NextResponse.json(
      { message: 'Insufficient permissions to update warehouses' },
      { status: 403 }
    );
  }

  const parsed = WarehouseUpdateSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { message: 'Invalid request body', errors: parsed.error.issues },
      { status: 400 }
    );
  }

  const inventory = (await createAdminClient()).schema('private');

  const { data: warehouse, error } = await inventory
    .from('inventory_warehouses')
    .update(parsed.data)
    .eq('id', id)
    .eq('ws_id', wsId)
    .select('id')
    .maybeSingle();

  if (error) {
    console.error('Error updating product warehouse', error);
    return NextResponse.json(
      { message: 'Error updating warehouse' },
      { status: 500 }
    );
  }

  if (!warehouse) {
    return NextResponse.json(
      { message: 'Warehouse not found' },
      { status: 404 }
    );
  }

  return NextResponse.json({ message: 'success' });
}
