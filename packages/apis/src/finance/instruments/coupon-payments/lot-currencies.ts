import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { NextResponse } from 'next/server';
import {
  mapInstrumentRpcError,
  refuseCentsCurrency,
  type RpcErrorLike,
} from '../shared';

interface LotProductQuery extends PromiseLike<{
  data: Array<{ id: string; product_id: string }> | null;
  error: RpcErrorLike | null;
}> {
  eq: (column: 'ws_id', value: string) => LotProductQuery;
  in: (column: 'id', values: string[]) => LotProductQuery;
}

/** The generated types do not know the instrument tables yet. */
interface LotProductClient {
  from: (table: 'finance_instrument_lots') => {
    select: (columns: string) => LotProductQuery;
  };
}

/** Ids travel in the address of the request, which has a limit. */
const IDS_AT_ONCE = 50;

/** The same refusal as for one lot, with one look per product. */
export async function refuseLotsWithCents(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  lotIds: string[]
): Promise<NextResponse | null> {
  const client = sbAdmin.schema('private') as unknown as LotProductClient;
  const products = new Set<string>();
  let found = 0;
  for (let at = 0; at < lotIds.length; at += IDS_AT_ONCE) {
    const { data, error } = await client
      .from('finance_instrument_lots')
      .select('id, product_id')
      .eq('ws_id', wsId)
      .in('id', lotIds.slice(at, at + IDS_AT_ONCE));
    if (error) return mapInstrumentRpcError(error);
    found += data?.length ?? 0;
    for (const lot of data ?? []) products.add(lot.product_id);
  }
  if (found !== lotIds.length) {
    return NextResponse.json(
      { message: 'Resource not found' },
      { status: 404 }
    );
  }
  for (const product of products) {
    const refused = await refuseCentsCurrency(
      sbAdmin,
      wsId,
      'product',
      product
    );
    if (refused) return refused;
  }
  return null;
}
