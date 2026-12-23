import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import {
  callPrivateInstrumentRpc,
  isMissingInstrumentSchemaError,
  type RpcErrorLike,
} from './shared';

/**
 * The portfolio with the purchase, line and bank transactions of every lot. A
 * database that does not know those yet still answers with the lots themselves.
 */
export async function readInstrumentPortfolio<T>(
  sbAdmin: TypedSupabaseClient,
  args: { p_actor_id: string; p_status: string | null; p_ws_id: string }
): Promise<{ data: T | null; error: RpcErrorLike | null }> {
  const answer = await callPrivateInstrumentRpc<T>(
    sbAdmin,
    'read_finance_instruments_overview',
    args
  );
  return answer.error && isMissingInstrumentSchemaError(answer.error)
    ? callPrivateInstrumentRpc<T>(
        sbAdmin,
        'read_finance_instruments_portfolio',
        args
      )
    : answer;
}
