// Test double for invoice route suites that cover route behaviour inside an
// enabled Invoices module. It forwards to the shared helper (which those
// suites mock) and reports the module as on. The gate itself is covered by
// `../invoice-route-access.test.ts`.
export { getFinanceRouteContext } from '@tuturuuu/apis/finance/request-access';

export async function financeInvoicesDenial() {
  return null;
}
