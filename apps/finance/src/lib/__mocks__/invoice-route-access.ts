import { NextResponse } from 'next/server';

// Test double for invoice route suites that cover route behaviour inside an
// enabled Invoices module. It forwards to the shared helper (which those
// suites mock) and reports the module as on. The gate itself is covered by
// `../invoice-route-access.test.ts`.
export { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

export const FINANCE_INVOICES_DISABLED_CODE = 'FINANCE_INVOICES_DISABLED';

export async function readFinanceInvoicesEnabled() {
  return true;
}

export function financeInvoicesDisabledResponse() {
  return NextResponse.json(
    { code: FINANCE_INVOICES_DISABLED_CODE },
    { status: 404 }
  );
}
