import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const INVOICE_API_DIR = join(
  __dirname,
  '../app/api/v1/workspaces/[wsId]/finance/invoices'
);

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === 'route.ts' ? [path] : [];
  });
}

// Every Finance invoice API route must resolve access through the Invoices
// module gate, so a new route cannot skip the ENABLE_FINANCE_INVOICES switch.
describe('Finance invoice API routes', () => {
  const files = routeFiles(INVOICE_API_DIR);

  it('finds the invoice route handlers', () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
  });

  it.each(files.map((file) => [relative(INVOICE_API_DIR, file), file]))(
    '%s uses the gated route access',
    (_name, file) => {
      const source = readFileSync(file, 'utf8');

      expect(source).toContain("from '@/lib/invoice-route-access'");
      expect(source).not.toContain('@tuturuuu/apis/finance/request-access');
      // A handler that opens its own admin client (API-key access) must check
      // the module flag itself.
      if (/createAdminClient\(/u.test(source)) {
        expect(source).toContain('financeInvoicesDenial(sbAdmin, wsId)');
      }
    }
  );
});

// Other Finance APIs that read or write invoice data check the same switch.
describe('Finance APIs outside /finance/invoices that touch invoice data', () => {
  const FINANCE_API_DIR = join(INVOICE_API_DIR, '..');

  it('gates every fee-lock route through the shared fee-lock access helper', () => {
    const access = readFileSync(
      join(FINANCE_API_DIR, 'fee-locks/access.ts'),
      'utf8'
    );
    expect(access).toContain('financeInvoicesDenial(');
    for (const file of routeFiles(join(FINANCE_API_DIR, 'fee-locks'))) {
      expect(readFileSync(file, 'utf8')).toContain('getFeeLockRouteContext(');
    }
  });

  it('gates the invoice creators filter', () => {
    const source = readFileSync(
      join(FINANCE_API_DIR, 'filter-users/route.ts'),
      'utf8'
    );
    expect(source).toContain('financeInvoicesDenial(sbAdmin, wsId)');
  });
});
