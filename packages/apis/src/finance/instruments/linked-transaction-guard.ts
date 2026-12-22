import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import type { PermissionsResult } from '@tuturuuu/utils/workspace-helper';
import { NextResponse } from 'next/server';
import { callPrivateInstrumentRpc } from './shared';

export interface LinkedInstrumentTransaction {
  link_id: string;
  lot_id: string | null;
  coupon_id: string | null;
  disposal_id: string | null;
  role: string;
}

function isLinkedInstrumentTransaction(
  value: unknown
): value is LinkedInstrumentTransaction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return typeof row.link_id === 'string' && typeof row.role === 'string';
}

/**
 * Checks whether a wallet_transaction is linked to an instrument event.
 * Fails closed on any missing client method, RPC/schema error (including
 * PGRST202 / 42883 / "does not exist"), undefined data, or unexpected payload.
 * Only an explicit, successful `data === null` authorizes an unlinked write.
 */
export async function findLinkedInstrumentTransaction(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  transactionId: string
): Promise<LinkedInstrumentTransaction | null> {
  const schemaFn = (sbAdmin as { schema?: unknown }).schema;
  if (typeof schemaFn !== 'function') {
    throw new Error('Instrument transaction link lookup unavailable');
  }
  const privateClient = sbAdmin.schema('private') as unknown as {
    rpc?: unknown;
  };
  if (typeof privateClient?.rpc !== 'function') {
    throw new Error('Instrument transaction link lookup unavailable');
  }

  const { data, error } = await callPrivateInstrumentRpc<unknown>(
    sbAdmin,
    'lookup_finance_instrument_transaction_link',
    {
      p_ws_id: wsId,
      p_transaction_id: transactionId,
    }
  );

  if (error) {
    throw new Error('Failed to check instrument transaction link');
  }

  if (data === null) {
    return null;
  }

  if (isLinkedInstrumentTransaction(data)) {
    return data;
  }

  throw new Error('Unexpected instrument link payload');
}

export function linkedInstrumentTransactionConflictResponse(
  link: LinkedInstrumentTransaction
): NextResponse {
  return NextResponse.json(
    {
      message: `Transaction is linked to instrument lot ${link.lot_id ?? 'unknown'} (${link.role}) and cannot be modified or deleted directly; void the instrument event instead.`,
      lotId: link.lot_id,
      role: link.role,
    },
    { status: 409 }
  );
}

async function guardLinks(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  transactionIds: string[],
  conflictResponse: (link: LinkedInstrumentTransaction) => NextResponse
): Promise<NextResponse | null> {
  try {
    for (const txId of transactionIds) {
      const link = await findLinkedInstrumentTransaction(sbAdmin, wsId, txId);
      if (link) return conflictResponse(link);
    }
    return null;
  } catch (err) {
    return NextResponse.json(
      {
        message:
          err instanceof Error
            ? err.message
            : 'Failed to check instrument transaction link',
      },
      { status: 500 }
    );
  }
}

/**
 * Returns a 409 response if any transaction in `transactionIds` is linked to an
 * instrument lot, or a 500 fail-closed response if verification fails, errors,
 * or returns anything other than explicit `null` or a valid link object.
 *
 * The 409 names the lot. Routes use `guardInstrumentLinkedWrites`, which names
 * it only for callers who may see every lot.
 */
export async function guardLinkedInstrumentTransactions(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  transactionIds: string[]
): Promise<NextResponse | null> {
  return guardLinks(
    sbAdmin,
    wsId,
    transactionIds,
    linkedInstrumentTransactionConflictResponse
  );
}

/**
 * Route guard for editing or deleting transactions. Same outcomes as
 * `guardLinkedInstrumentTransactions`, but the 409 omits the lot and role
 * unless the caller has `manage_finance`: other callers may lack access to the
 * wallet or the lot, and the guard runs before those checks.
 */
export async function guardInstrumentLinkedWrites(
  context: {
    normalizedWsId: string;
    permissions: Pick<PermissionsResult, 'withoutPermission'>;
    sbAdmin: TypedSupabaseClient;
  },
  transactionIds: string[]
): Promise<NextResponse | null> {
  return guardLinks(
    context.sbAdmin,
    context.normalizedWsId,
    transactionIds,
    (link) =>
      context.permissions.withoutPermission('manage_finance')
        ? NextResponse.json(
            {
              message:
                'Transaction is linked to an instrument event and cannot be modified or deleted directly.',
            },
            { status: 409 }
          )
        : linkedInstrumentTransactionConflictResponse(link)
  );
}
