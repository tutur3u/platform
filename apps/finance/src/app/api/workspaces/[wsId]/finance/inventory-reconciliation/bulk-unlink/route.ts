import { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { privateFinanceDataClient } from '../private-client';
import { deleteEntryPayments } from './payment-deletes';

const payloadSchema = z.object({
  entryIds: z.array(z.guid()).min(1).max(100),
});

interface Params {
  params: Promise<{ wsId: string }>;
}

export async function POST(request: Request, { params }: Params) {
  try {
    const payload = payloadSchema.safeParse(await request.json());
    if (!payload.success) {
      return NextResponse.json(
        { message: 'Select between 1 and 100 valid entries' },
        { status: 400 }
      );
    }
    const { wsId } = await params;
    const access = await getFinanceRouteContext(
      request,
      wsId,
      await resolveFinanceRouteAuthContext(request)
    );
    if (access.response) return access.response;
    const { normalizedWsId, permissions, sbAdmin, user } = access.context;
    if (permissions.withoutPermission('manage_finance')) {
      return NextResponse.json(
        { message: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    const entryIds = [...new Set(payload.data.entryIds)];
    const privateClient = privateFinanceDataClient(sbAdmin);
    const { data: linkedEntries, error: linkedEntriesError } =
      await privateClient
        .from<{ wallet_transaction_id: string | null }>(
          'inventory_finance_entries'
        )
        .select('wallet_transaction_id')
        .eq('ws_id', normalizedWsId)
        .in('id', entryIds);
    if (linkedEntriesError) throw linkedEntriesError;
    // The database refuses the whole request when an entry is missing, which
    // would come after its payments are gone.
    if (linkedEntries?.length !== entryIds.length) {
      return NextResponse.json(
        { message: 'Some of these entries are not in this workspace' },
        { status: 400 }
      );
    }
    const denied = await deleteEntryPayments(
      access.context,
      linkedEntries.flatMap((entry) =>
        entry.wallet_transaction_id ? [entry.wallet_transaction_id] : []
      )
    );
    if (denied) return denied;

    const { error } = await privateClient.rpc(
      'bulk_unlink_inventory_finance_entries',
      {
        p_actor_id: user.id,
        p_entry_ids: entryIds,
        p_ws_id: normalizedWsId,
      }
    );
    if (error) throw error;
    return NextResponse.json({
      count: entryIds.length,
      entries: entryIds.map((entryId) => ({
        entryId,
        status: 'pending',
        transactionId: null,
      })),
    });
  } catch (error) {
    console.error('Inventory Finance bulk unlink failed', error);
    return NextResponse.json(
      { message: 'Failed to unlink reconciliation entries' },
      { status: 500 }
    );
  }
}
