import {
  type FinanceRouteAuthContext,
  type FinanceRouteContextResult,
  getFinanceRouteContext as getWorkspaceFinanceRouteContext,
} from '@tuturuuu/apis/finance/request-access';
import { verifyAppSessionRequest } from '@tuturuuu/auth/app-session';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import {
  FINANCE_INVOICES_CONFIG_ID,
  isFinanceInvoicesConfigEnabled,
} from './invoices-module';

export type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

export const FINANCE_INVOICES_DISABLED_CODE = 'FINANCE_INVOICES_DISABLED';

export async function readFinanceInvoicesEnabled(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  const { data, error } = await sbAdmin
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', FINANCE_INVOICES_CONFIG_ID)
    .maybeSingle();

  if (error) {
    // Log only the message: the error object may carry a Supabase error body.
    console.error(
      '[finance-invoices] module flag lookup failed; treating as off:',
      error.message
    );
    return false;
  }

  return isFinanceInvoicesConfigEnabled(data?.value);
}

export function financeInvoicesDisabledResponse() {
  return NextResponse.json(
    {
      code: FINANCE_INVOICES_DISABLED_CODE,
      message: 'Invoices are not enabled for this workspace',
    },
    { status: 404, headers: { 'Cache-Control': 'no-store' } }
  );
}

/**
 * Inventory records its sales as invoices through these routes with its own
 * app session. Those sales belong to Inventory, so the Finance Invoices
 * module switch does not apply to them.
 */
function isInventorySessionRequest(request: Request) {
  return verifyAppSessionRequest(request, { targetApp: ['inventory'] }).ok;
}

/**
 * Same contract as the shared `getFinanceRouteContext`, plus the Invoices
 * module gate: after authentication and workspace resolution, a workspace
 * without `ENABLE_FINANCE_INVOICES=true` gets a 404. Invoice route handlers
 * import this in place of the shared helper.
 */
export async function getFinanceRouteContext(
  request: Request,
  rawWsId: string,
  authContext?: FinanceRouteAuthContext
): Promise<FinanceRouteContextResult> {
  const access = await getWorkspaceFinanceRouteContext(
    request,
    rawWsId,
    authContext
  );

  if (access.response || isInventorySessionRequest(request)) return access;

  const enabled = await readFinanceInvoicesEnabled(
    access.context.sbAdmin,
    access.context.normalizedWsId
  );

  return enabled ? access : { response: financeInvoicesDisabledResponse() };
}
