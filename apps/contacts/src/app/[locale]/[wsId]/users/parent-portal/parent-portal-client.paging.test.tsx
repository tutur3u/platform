/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  releaseInvoiceId,
  digest2,
  renderClient,
  previewPath,
  familyRow,
  previewItem,
} from './parent-portal-client.fixtures';

describe('ParentPortalClient paging, eligibility and capacity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('disables stale preview checkboxes, withdraw, pager, and publish while paging or filtering loads', async () => {
    let resolvePage2!: (value: unknown) => void;
    const page2Promise = new Promise((resolve) => {
      resolvePage2 = resolve;
    });
    let resolveReport!: (value: unknown) => void;
    const reportPromise = new Promise((resolve) => {
      resolveReport = resolve;
    });
    const changedRelease = '8b000000-0000-4000-8000-0000000000d1';
    const usage = {
      learning: 2,
      learningMax: 50,
      invoices: 1,
      invoicesMax: 50,
    };

    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(previewPath)) {
        const params = new URL(path, 'https://example.test').searchParams;
        if (params.get('kind') === 'report') return reportPromise;
        if (params.get('offset') === '100') return page2Promise;
        return {
          items: [
            previewItem({
              source_id: '8b000000-0000-4000-8000-0000000000c1',
              title: 'December Report',
            }),
            previewItem({
              digest: digest2,
              kind: 'metric',
              release_id: changedRelease,
              release_state: 'changed',
              source_id: '8b000000-0000-4000-8000-0000000000c2',
              title: 'Homework Mark',
            }),
          ],
          page: { limit: 100, offset: 0, total: 250 },
          usage,
          canViewInvoices: true,
        };
      }
      return {
        families: [familyRow()],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });
    renderClient();

    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('December Report')).toBeInTheDocument();

    const page1Checks = screen.getAllByRole('checkbox');
    fireEvent.click(page1Checks[0] as HTMLElement);
    expect(page1Checks[0]).toBeChecked();
    expect(
      screen.getByRole('button', { name: 'publish_selected:{"count":1}' })
    ).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    await waitFor(() =>
      expect(screen.getAllByRole('checkbox')[0]).toBeDisabled()
    );
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toBeDisabled();
      expect(checkbox).not.toBeChecked();
    }
    const withdrawBtn = screen.getByRole('button', { name: /^withdraw_item:/ });
    const publishBtn = screen.getByRole('button', {
      name: 'publish_selected:{"count":0}',
    });
    expect(withdrawBtn).toBeDisabled();
    expect(publishBtn).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'previous_page' })
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'next_page' })).toBeDisabled();

    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
    fireEvent.click(withdrawBtn);
    fireEvent.click(publishBtn);
    expect(mocks.json).not.toHaveBeenCalledWith(
      `${previewPath}/publish`,
      expect.anything()
    );
    expect(mocks.json).not.toHaveBeenCalledWith(
      `${previewPath}/revoke`,
      expect.anything()
    );

    resolvePage2({
      items: [
        previewItem({
          digest: digest2,
          kind: 'attempt',
          source_id: '8b000000-0000-4000-8000-0000000000c3',
          title: 'Page 2 Quiz',
        }),
      ],
      page: { limit: 100, offset: 100, total: 250 },
      usage,
      canViewInvoices: true,
    });
    expect(await screen.findByText('Page 2 Quiz')).toBeInTheDocument();
    const page2Check = screen.getByRole('checkbox');
    expect(page2Check).not.toBeDisabled();
    expect(page2Check).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: 'previous_page' })
    ).not.toBeDisabled();

    fireEvent.click(page2Check);
    expect(
      screen.getByRole('button', { name: 'publish_selected:{"count":1}' })
    ).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'kind.report' }));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeDisabled());
    expect(screen.getByRole('checkbox')).not.toBeChecked();
    expect(
      screen.getByRole('button', { name: 'publish_selected:{"count":0}' })
    ).toBeDisabled();

    resolveReport({
      items: [
        previewItem({
          source_id: '8b000000-0000-4000-8000-0000000000c1',
          title: 'Filtered Report',
        }),
      ],
      page: { limit: 100, offset: 0, total: 1 },
      usage,
      canViewInvoices: true,
    });
    expect(await screen.findByText('Filtered Report')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).not.toBeDisabled();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('disables stale family rows while searching and reloads cached preview pages after publish', async () => {
    let resolveSearch!: (value: unknown) => void;
    const searchPromise = new Promise((resolve) => {
      resolveSearch = resolve;
    });
    let resolveReloadAll!: (value: unknown) => void;
    const reloadAllPromise = new Promise((resolve) => {
      resolveReloadAll = resolve;
    });
    let allPreviewCalls = 0;

    mocks.json.mockImplementation(async (path: string) => {
      if (path === `${previewPath}/publish`) {
        return { published: 1 };
      }
      if (path.startsWith(previewPath)) {
        const params = new URL(path, 'https://example.test').searchParams;
        if (params.get('kind') === 'report') {
          return {
            items: [previewItem({ title: 'Report Filter Item' })],
            page: { limit: 100, offset: 0, total: 1 },
            usage: {
              learning: 0,
              learningMax: 50,
              invoices: 0,
              invoicesMax: 50,
            },
            canViewInvoices: true,
          };
        }
        allPreviewCalls += 1;
        if (allPreviewCalls > 1) return reloadAllPromise;
        return {
          items: [previewItem({ title: 'All Report' })],
          page: { limit: 100, offset: 0, total: 1 },
          usage: {
            learning: 0,
            learningMax: 50,
            invoices: 0,
            invoicesMax: 50,
          },
          canViewInvoices: true,
        };
      }
      const params = new URL(path, 'https://example.test').searchParams;
      if (params.get('q') === 'Mia') return searchPromise;
      return {
        families: [
          familyRow({ child_name: 'Sam' }),
          familyRow({
            active_releases: 0,
            child_name: 'Kim',
            link_id: '8b000000-0000-4000-8000-000000000020',
            verification_id: null,
            verified_at: null,
          }),
        ],
        page: { limit: 50, offset: 0, total: 120 },
      };
    });
    renderClient();

    expect(await screen.findByText('Sam')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'search_label' }), {
      target: { value: 'Mia' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'search' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'open' })).toBeDisabled()
    );
    expect(screen.getByRole('button', { name: 'verify' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'next_page' })).toBeDisabled();

    resolveSearch({
      families: [familyRow({ child_name: 'Mia' })],
      page: { limit: 50, offset: 0, total: 1 },
    });
    expect(await screen.findByText('Mia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'open' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect(await screen.findByText('All Report')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'kind.report' }));
    expect(await screen.findByText('Report Filter Item')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(
      screen.getByRole('button', { name: 'publish_selected:{"count":1}' })
    );
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('published:{"count":1}')
    );

    fireEvent.click(screen.getByRole('button', { name: 'all_kinds' }));
    await waitFor(() => expect(screen.getByRole('checkbox')).toBeDisabled());
    expect(
      screen.getByRole('button', { name: 'publish_selected:{"count":0}' })
    ).toBeDisabled();

    resolveReloadAll({
      items: [
        previewItem({
          release_id: releaseInvoiceId,
          release_state: 'published',
          title: 'All Report',
        }),
      ],
      page: { limit: 100, offset: 0, total: 1 },
      usage: { learning: 1, learningMax: 50, invoices: 0, invoicesMax: 50 },
      canViewInvoices: true,
    });
    expect(await screen.findByText('state.published')).toBeInTheDocument();
    expect(allPreviewCalls).toBe(2);
  });

  it('distinguishes results-only, invoices-only, and both-full capacity notices while preserving invoice visibility', async () => {
    const reportEntry = previewItem({
      source_id: '8b000000-0000-4000-8000-0000000000e1',
      title: 'Term Report',
    });
    const invoiceEntry = previewItem({
      amount: '150000',
      currency: 'VND',
      digest: digest2,
      grade: null,
      invoice_created_at: '2026-12-12T20:00:00Z',
      kind: 'invoice',
      paid_amount: '150000',
      source_id: '8b000000-0000-4000-8000-0000000000e2',
      title: null,
    });

    const mountCase = async (options: {
      canViewInvoices: boolean;
      items: ReturnType<typeof previewItem>[];
      usage: {
        invoices: number | null;
        invoicesMax: number;
        learning: number;
        learningMax: number;
      };
    }) => {
      mocks.json.mockImplementation(async (path: string) => {
        if (path.startsWith(previewPath)) {
          return {
            canViewInvoices: options.canViewInvoices,
            items: options.items,
            page: { limit: 100, offset: 0, total: options.items.length },
            usage: options.usage,
          };
        }
        return {
          families: [familyRow({ active_releases: 0, hidden_releases: 50 })],
          page: { limit: 50, offset: 0, total: 1 },
        };
      });
      const view = renderClient();
      fireEvent.click(await screen.findByRole('button', { name: 'open' }));
      await screen.findAllByRole('checkbox');
      return view;
    };

    const learningOnly = await mountCase({
      canViewInvoices: true,
      items: [reportEntry, invoiceEntry],
      usage: { invoices: 0, invoicesMax: 50, learning: 50, learningMax: 50 },
    });
    const [reportCheck1, invoiceCheck1] = screen.getAllByRole('checkbox');
    expect(reportCheck1).toBeDisabled();
    expect(invoiceCheck1).not.toBeDisabled();
    expect(screen.getByText('capacity_reached_learning')).toBeInTheDocument();
    expect(screen.queryByText('capacity_reached')).toBeNull();
    expect(screen.queryByText('capacity_reached_invoices')).toBeNull();
    expect(
      screen.getByText(
        'capacity:{"learning":50,"learningMax":50,"invoices":0,"invoicesMax":50}'
      )
    ).toBeInTheDocument();
    learningOnly.unmount();

    const invoicesOnly = await mountCase({
      canViewInvoices: true,
      items: [reportEntry, invoiceEntry],
      usage: { invoices: 50, invoicesMax: 50, learning: 0, learningMax: 50 },
    });
    const [reportCheck2, invoiceCheck2] = screen.getAllByRole('checkbox');
    expect(reportCheck2).not.toBeDisabled();
    expect(invoiceCheck2).toBeDisabled();
    expect(screen.getByText('capacity_reached_invoices')).toBeInTheDocument();
    expect(screen.queryByText('capacity_reached')).toBeNull();
    expect(screen.queryByText('capacity_reached_learning')).toBeNull();
    invoicesOnly.unmount();

    const bothFull = await mountCase({
      canViewInvoices: true,
      items: [reportEntry, invoiceEntry],
      usage: { invoices: 50, invoicesMax: 50, learning: 50, learningMax: 50 },
    });
    const [reportCheck3, invoiceCheck3] = screen.getAllByRole('checkbox');
    expect(reportCheck3).toBeDisabled();
    expect(invoiceCheck3).toBeDisabled();
    expect(screen.getByText('capacity_reached')).toBeInTheDocument();
    expect(screen.queryByText('capacity_reached_learning')).toBeNull();
    expect(screen.queryByText('capacity_reached_invoices')).toBeNull();
    bothFull.unmount();

    const withoutInvoices = await mountCase({
      canViewInvoices: false,
      items: [reportEntry],
      usage: {
        invoices: null,
        invoicesMax: 50,
        learning: 50,
        learningMax: 50,
      },
    });
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(
      screen.getByText('capacity_learning:{"learning":50,"learningMax":50}')
    ).toBeInTheDocument();
    expect(screen.getByText('capacity_reached_learning')).toBeInTheDocument();
    expect(screen.queryByText('capacity_reached')).toBeNull();
    expect(screen.queryByText('capacity_reached_invoices')).toBeNull();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();
    withoutInvoices.unmount();
  });
});
