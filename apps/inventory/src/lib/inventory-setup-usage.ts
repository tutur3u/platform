import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';

type SetupKind = 'unit' | 'warehouse';

const REFUSALS = {
  unit: {
    column: 'unit_id',
    invoices: {
      code: 'UNIT_HAS_INVOICES',
      message: 'This unit is used in invoices, so it cannot be deleted.',
    },
    inUse: {
      code: 'UNIT_IN_USE',
      message: 'Other records still use this unit, so it cannot be deleted.',
    },
  },
  warehouse: {
    column: 'warehouse_id',
    invoices: {
      code: 'WAREHOUSE_HAS_INVOICES',
      message: 'This warehouse is used in invoices, so it cannot be deleted.',
    },
    inUse: {
      code: 'WAREHOUSE_IN_USE',
      message:
        'Other records still use this warehouse, so it cannot be deleted.',
    },
  },
} as const;

/**
 * Refuses to delete a unit or warehouse that an invoice line names. Deleting
 * the record would break or remove that line. The caller first confirms that
 * the record belongs to the authorized workspace.
 */
export async function refuseSetupDeleteWithInvoices(
  sbAdmin: TypedSupabaseClient,
  kind: SetupKind,
  id: string
): Promise<NextResponse | null> {
  const { column, invoices } = REFUSALS[kind];
  const { data, error } = await sbAdmin
    .from('finance_invoice_products')
    .select('invoice_id')
    .eq(column, id)
    .limit(1);

  if (error) {
    console.error(`Error validating ${kind} invoice usage`, error);
    return NextResponse.json(
      { message: `Failed to validate ${kind} usage` },
      { status: 500 }
    );
  }

  return data.length > 0 ? NextResponse.json(invoices, { status: 409 }) : null;
}

/**
 * Answers a delete that the database refused because other records still need
 * the unit or warehouse. Returns null for every other failure.
 */
export function setupDeleteRefusedByDatabase(
  kind: SetupKind,
  error: { code?: string; message?: string }
): NextResponse | null {
  const { inUse, invoices } = REFUSALS[kind];
  if (error.message === invoices.code) {
    return NextResponse.json(invoices, { status: 409 });
  }
  // 23503: a foreign key still points here. 23514: a merged warehouse.
  return error.code === '23503' || error.code === '23514'
    ? NextResponse.json(inUse, { status: 409 })
    : null;
}
