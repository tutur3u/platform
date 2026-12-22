import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  FINANCE_INVOICES_CONFIG_ID,
  type FinanceInvoicesState,
  isFinanceInvoicesConfigEnabled,
} from './invoices-module';

/** Reads the Invoices setting. `wsId` is the resolved workspace id. */
export async function readFinanceInvoicesState(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<FinanceInvoicesState> {
  const { data, error } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', FINANCE_INVOICES_CONFIG_ID)
    .maybeSingle();

  if (error) {
    // Log only the message: the error object may carry a Supabase error body.
    console.error(
      '[finance-invoices] module flag lookup failed:',
      error.message
    );
    return 'unknown';
  }

  return isFinanceInvoicesConfigEnabled(data?.value) ? 'on' : 'off';
}

/** Page-side read, for server components that hold no admin client. */
export async function getFinanceInvoicesState(wsId: string) {
  return readFinanceInvoicesState(await createAdminClient(), wsId);
}
