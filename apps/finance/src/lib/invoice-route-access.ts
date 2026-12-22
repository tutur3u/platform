import {
  type FinanceRouteAuthContext,
  type FinanceRouteContextResult,
  getFinanceRouteContext as getWorkspaceFinanceRouteContext,
} from '@tuturuuu/apis/finance/request-access';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { NextResponse } from 'next/server';
import { readFinanceInvoicesState } from './invoices-state';

export type { FinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

export const FINANCE_INVOICES_DISABLED_CODE = 'FINANCE_INVOICES_DISABLED';

/** The setting could not be read; the module may be on or off. */
export const FINANCE_INVOICES_UNAVAILABLE_CODE = 'FINANCE_INVOICES_UNAVAILABLE';

/**
 * The refusal for a workspace whose Invoices module is not known to be on, or
 * null when it is on: 404 when the module is off, 503 when the setting could
 * not be read, so a failed lookup never reads as a switched-off module.
 */
export async function financeInvoicesDenial(
  sbAdmin: TypedSupabaseClient,
  wsId: string
) {
  const state = await readFinanceInvoicesState(sbAdmin, wsId);
  if (state === 'on') return null;

  return state === 'off'
    ? NextResponse.json(
        {
          code: FINANCE_INVOICES_DISABLED_CODE,
          message: 'Invoices are not enabled for this workspace',
        },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      )
    : NextResponse.json(
        {
          code: FINANCE_INVOICES_UNAVAILABLE_CODE,
          message: 'Could not check the Invoices setting. Try again.',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
}

/**
 * `POST /finance/invoices` is the shared sale endpoint: Inventory web and
 * mobile record their sales through it with any session type. The handler
 * accepts create_inventory_sales or create_invoices, so Finance invoice
 * creation through this API also stays open while the module is off. Every
 * other invoice handler, and every other method, is gated.
 */
function isSharedSaleCreate(request: Request) {
  if (request.method !== 'POST') return false;
  return /\/finance\/invoices\/?$/u.test(new URL(request.url).pathname);
}

/**
 * Same contract as the shared `getFinanceRouteContext`, plus the Invoices
 * module gate: after authentication and workspace resolution, a workspace
 * without `ENABLE_FINANCE_INVOICES=true` gets a 404, and a failed lookup of
 * that setting a 503. Invoice route handlers import this in place of the
 * shared helper.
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

  const denial = await financeInvoicesDenial(
    access.context.sbAdmin,
    access.context.normalizedWsId
  );

  return denial ? { response: denial } : access;
}
