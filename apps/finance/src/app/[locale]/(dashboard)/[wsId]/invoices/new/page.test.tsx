import { workspaceDay } from '@tuturuuu/utils/class-day';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getFinanceWorkspaceContext: vi.fn(),
  newInvoicePage: vi.fn(() => null),
}));

vi.mock('@tuturuuu/ui/finance/invoices/new-invoice-page', () => ({
  default: mocks.newInvoicePage,
}));
vi.mock('@/lib/workspace', () => ({
  getFinanceWorkspaceContext: mocks.getFinanceWorkspaceContext,
}));
vi.mock('next/navigation', () => ({ notFound: vi.fn() }));
vi.mock('next/server', () => ({ connection: vi.fn() }));

import WorkspaceNewInvoicePage from './page';

async function timezoneGivenToTheForm(chosen: string | null) {
  mocks.getFinanceWorkspaceContext.mockResolvedValue({
    currency: 'VND',
    invoiceDefaults: {},
    permissions: { containsPermission: () => true },
    // The context replaces a missing choice with UTC; the workspace does not.
    timezone: chosen && chosen !== 'auto' ? chosen : 'UTC',
    user: { id: 'user-1' },
    workspace: { timezone: chosen },
    wsId: 'workspace-1',
  });
  const page = await WorkspaceNewInvoicePage({
    params: Promise.resolve({ locale: 'vi', wsId: 'workspace-1' }),
  });
  const form = page.props.children;
  expect(form.type).toBe(mocks.newInvoicePage);
  return form.props.workspaceTimezone;
}

describe('new invoice page', () => {
  // 00:30 on 1 August in Vietnam, still 31 July in UTC. The form reads the zone
  // with the same rule as workspaceDay.
  it.each([
    [null, '2026-08-01'],
    ['auto', '2026-08-01'],
    ['Asia/Ho_Chi_Minh', '2026-08-01'],
    ['UTC', '2026-07-31'],
    ['America/New_York', '2026-07-31'],
  ])(
    'gives the form the zone chosen by the workspace: %s',
    async (chosen, day) => {
      const timezone = await timezoneGivenToTheForm(chosen);

      expect(timezone).toBe(chosen);
      expect(workspaceDay(new Date('2026-07-31T17:30:00Z'), timezone)).toBe(
        day
      );
    }
  );
});
