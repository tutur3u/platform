import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuditRows } from './audit-rows';
import {
  InventoryOperatorContent,
  type InventoryOperatorContentProps,
} from './inventory-operator-content';
import { getInventoryQueryState } from './inventory-query-state';
import { useInventoryData } from './use-inventory-data';

const api = vi.hoisted(() => ({ listInventoryAuditLogs: vi.fn() }));

vi.mock('@tuturuuu/internal-api/inventory', () => api);
vi.mock('nuqs', () => ({
  parseAsString: { withDefault: (value: string) => value },
  useQueryStates: (defaults: Record<string, string>) => [defaults, vi.fn()],
}));
vi.mock('./bundle-components-panel', () => ({
  BundleComponentsPanel: () => null,
}));
vi.mock('./catalog-workspace-panel', () => ({
  CatalogWorkspacePanel: () => null,
}));
vi.mock('./commerce-panel', () => ({ CommercePanel: () => null }));
vi.mock('./costing-panel', () => ({ CostingPanel: () => null }));
vi.mock('./inventory-guidance', () => ({ InventoryGuidance: () => null }));
vi.mock('./overview-panel', () => ({ OverviewPanel: () => null }));
vi.mock('./payments-hub-panel', () => ({ PaymentsHubPanel: () => null }));
vi.mock('./promotions-workspace-panel', () => ({
  PromotionsWorkspacePanel: () => null,
}));
vi.mock('./setup-panel', () => ({ SetupPanel: () => null }));
vi.mock('./simple-rows', () => ({ SimpleRows: () => null }));
vi.mock('./stock-workspace-panel', () => ({ StockWorkspacePanel: () => null }));
vi.mock('./storefront-analytics-panel', () => ({
  StorefrontAnalyticsPanel: () => null,
}));
vi.mock('./storefront-listings-panel', () => ({
  StorefrontListingsPanel: () => null,
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string, params?: Record<string, unknown>) => {
    if (key === 'audit.systemActor') return 'System';
    if (key === 'audit.changedFields') {
      return `${params?.count ?? 0} fields changed`;
    }
    if (key === 'empty') return 'No inventory records match this view.';
    if (key === 'showing') {
      return `Showing ${params?.loaded} of ${params?.total}`;
    }
    return key;
  },
}));

describe('AuditRows', () => {
  it('renders camelCase audit records without undefined fallbacks', () => {
    const html = renderToStaticMarkup(
      <AuditRows
        rows={[
          {
            actor: {
              authUid: null,
              displayName: null,
              workspaceUserId: null,
            },
            after: { name: 'Fuel' },
            auditRecordId: 'audit-1',
            before: {},
            changedFields: ['name'],
            entityId: 'unit-1',
            entityKind: 'unit',
            entityLabel: 'Fuel',
            eventKind: 'created',
            fieldChanges: [
              {
                after: 'Fuel',
                before: null,
                field: 'name',
                label: 'name',
              },
            ],
            occurredAt: '2026-06-12T10:00:00.000Z',
            source: 'inventory',
            summary: 'Created unit Fuel',
          },
        ]}
      />
    );

    expect(html).toContain('Created unit Fuel');
    expect(html).toContain('Created');
    expect(html).toContain('Unit');
    expect(html).toContain('System');
    expect(html).not.toContain('undefined');
  });
});

describe('activity list', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  function event(number: number) {
    return {
      actor: { authUid: null, displayName: null, workspaceUserId: null },
      auditRecordId: `event-${number}`,
      changedFields: [],
      entityId: null,
      entityKind: 'unit',
      entityLabel: null,
      eventKind: 'created',
      fieldChanges: [],
      occurredAt: '2026-06-12T10:00:00.000Z',
      source: 'inventory',
      summary: `Event ${number}.`,
    };
  }

  /** Serves the newest event first, like the route. */
  function serve(total: number) {
    const events = Array.from({ length: total }, (_, index) =>
      event(total - index)
    );
    api.listInventoryAuditLogs.mockImplementation(
      async (_wsId: string, query: { limit: number; offset: number }) => ({
        count: events.length,
        data: events.slice(query.offset, query.offset + query.limit),
      })
    );
    return events;
  }

  function Page() {
    const data = useInventoryData('ws', 'audits');
    const { isError, isLoading } = getInventoryQueryState(
      data,
      'audits',
      'products',
      'checkouts'
    );
    const empty = { results: [] };
    const search = {
      bundleSearch: empty,
      categorySearch: empty,
      checkoutSearch: empty,
      costingSearch: empty,
      products: [],
      promotionSearch: empty,
      revenueShareSearch: empty,
      storefrontSearch: empty,
    } as unknown as InventoryOperatorContentProps['search'];
    return (
      <InventoryOperatorContent
        canExportSales={false}
        catalogTab="products"
        commerceLoading={false}
        commerceTab="checkouts"
        data={data}
        isError={isError}
        isLoading={isLoading}
        onTabChange={vi.fn()}
        search={search}
        view="audits"
        wsId="ws"
      />
    );
  }

  function openPage() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    );
  }

  const shown = () =>
    screen.queryAllByText(/^Event \d+\.$/u).map((node) => node.textContent);
  const loadMore = () =>
    fireEvent.click(screen.getByRole('button', { name: 'loadMore' }));

  it('loads 120 events in three steps without gaps or repeats', async () => {
    const events = serve(120);
    openPage();
    await screen.findByText('Showing 50 of 120');
    expect(shown()).toHaveLength(50);

    loadMore();
    await screen.findByText('Showing 100 of 120');
    loadMore();
    await screen.findByText('Showing 120 of 120');

    expect(shown()).toEqual(events.map(({ summary }) => summary));
    expect(screen.queryByRole('button', { name: 'loadMore' })).toBeNull();
    expect(
      api.listInventoryAuditLogs.mock.calls.map(([, query]) => query)
    ).toEqual([
      { limit: 50, offset: 0 },
      { limit: 50, offset: 50 },
      { limit: 50, offset: 100 },
    ]);
  }, 20_000);

  it('lists an event once when a new one moves the offset', async () => {
    const events = serve(120);
    openPage();
    await screen.findByText('Showing 50 of 120');

    events.unshift(event(121));
    loadMore();
    await screen.findByText('Showing 99 of 120');
    loadMore();
    await screen.findByText('Showing 120 of 120');

    // The newest event appears on the next refresh; none of the others is lost.
    expect(shown()).toEqual(events.slice(1).map(({ summary }) => summary));
  }, 20_000);

  it('searches everything loaded and keeps the footer without a match', async () => {
    serve(120);
    openPage();
    await screen.findByText('Showing 50 of 120');

    fireEvent.change(screen.getByPlaceholderText('audit.searchPlaceholder'), {
      target: { value: 'Event 60.' },
    });
    expect(screen.getByText('audit.noMatches')).toBeTruthy();
    expect(screen.getByText('Showing 50 of 120')).toBeTruthy();

    loadMore();
    await waitFor(() => expect(shown()).toEqual(['Event 60.']));
    expect(screen.getByText('Showing 100 of 120')).toBeTruthy();
  }, 20_000);

  it('shows no footer for 50 events', async () => {
    serve(50);
    openPage();
    await screen.findByText('Event 50.');

    expect(shown()).toHaveLength(50);
    expect(screen.queryByText(/^Showing/u)).toBeNull();
    expect(screen.queryByRole('button', { name: 'loadMore' })).toBeNull();
  });

  it('keeps the list after a failed load and can try again', async () => {
    serve(120);
    openPage();
    await screen.findByText('Showing 50 of 120');

    api.listInventoryAuditLogs.mockRejectedValueOnce(new Error('offline'));
    loadMore();
    expect((await screen.findByRole('alert')).textContent).toBe('errorTitle');
    expect(shown()).toHaveLength(50);

    loadMore();
    await screen.findByText('Showing 100 of 120');
    expect(shown()).toHaveLength(100);
    expect(screen.queryByRole('alert')).toBeNull();
  }, 20_000);
});
