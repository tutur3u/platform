import {
  type FinanceRouteAuthContext,
  type FinanceRouteContextResult,
  getFinanceRouteContext as getWorkspaceFinanceRouteContext,
} from '@tuturuuu/apis/finance/request-access';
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
 * `POST /finance/invoices` is the shared sale endpoint: Inventory web and
 * mobile record their sales through it with any session type, and the handler
 * requires Inventory sale permission. Those sales belong to Inventory, so the
 * Finance Invoices switch does not apply to that one handler. Every other
 * invoice handler, and every other method, is gated.
 */
function isSharedSaleCreate(request: Request) {
  if (request.method !== 'POST') return false;
  return /\/finance\/invoices\/?$/u.test(new URL(request.url).pathname);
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

  if (access.response || isSharedSaleCreate(request)) return access;

  const enabled = await readFinanceInvoicesEnabled(
    access.context.sbAdmin,
    access.context.normalizedWsId
  );

  return enabled ? access : { response: financeInvoicesDisabledResponse() };
}
