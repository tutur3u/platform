import type { TypedSupabaseClient } from '@tuturuuu/supabase';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import type { FinanceRouteAuthContext } from '../../request-access';

// Helper function to verify transaction belongs to workspace
export async function verifyTransactionWorkspace(
  transactionId: string,
  wsId: string,
  supabase?: TypedSupabaseClient
) {
  const sbClient = supabase || (await createAdminClient());
  const { data, error } = await sbClient
    .from('wallet_transactions')
    .select('id, wallet_id')
    .eq('id', transactionId)
    .single();
  if (error || !data) {
    console.error('Error verifying transaction workspace:', {
      transactionId,
      wsId,
      error: error?.message,
    });
    return null;
  }
  const { data: wallet, error: walletError } = await sbClient
    .schema('private')
    .from('workspace_wallets')
    .select('id')
    .eq('id', data.wallet_id)
    .eq('ws_id', wsId)
    .maybeSingle();
  if (walletError || !wallet) {
    console.error('Error verifying transaction wallet workspace:', {
      transactionId,
      wsId,
      error: walletError?.message,
    });
    return null;
  }
  return data;
}

export interface Params {
  params: Promise<{
    transactionId: string;
    wsId: string;
  }>;
}

export interface DeleteTransactionOptions {
  authContext?: FinanceRouteAuthContext;
  /** Removes the files of a deleted transaction. Runs once per row. */
  onDeleteFiles?: (input: {
    request: Request;
    transactionId: string;
    wsId: string;
  }) => Promise<void> | void;
}

export const TransactionUpdateSchema = z.object({
  description: z.string().optional(),
  amount: z.number().optional(),
  origin_wallet_id: z.guid().optional(),
  category_id: z.guid().optional(),
  taken_at: z.string().or(z.date()).optional(),
  report_opt_in: z.boolean().optional(),
  exclude_from_everyday_override: z.boolean().nullable().optional(),
  tag_ids: z.array(z.guid()).optional(),
  is_amount_confidential: z.boolean().optional(),
  is_description_confidential: z.boolean().optional(),
  is_category_confidential: z.boolean().optional(),
});

export const TransactionRouteParamsSchema = z.object({
  transactionId: z.guid(),
  wsId: z.string().trim().min(1),
});
