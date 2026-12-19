/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  wsId,
  digest2,
  releaseInvoiceId,
  renderClientWithRetryDefaults,
  previewPath,
  familyRow,
  previewItem,
} from './parent-portal-client.fixtures';

describe('ParentPortalClient retries, cache eviction and reloads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not retry portal_disabled errors and keeps default transient retries on 503', async () => {
    let disabledCalls = 0;
    mocks.json.mockImplementation(async () => {
      disabledCalls += 1;
      throw { status: 403, code: 'portal_disabled' };
    });

    const disabledView = renderClientWithRetryDefaults();
    expect(await screen.findByText('portal_disabled')).toBeInTheDocument();
    expect(disabledCalls).toBe(1);
    disabledView.unmount();

    let transientCalls = 0;
    mocks.json.mockImplementation(async () => {
      transientCalls += 1;
      throw { status: 503 };
    });

    renderClientWithRetryDefaults({ retryDelay: 0 });
    expect(await screen.findByText('unavailable')).toBeInTheDocument();
    expect(transientCalls).toBe(4);
  });

  it('keeps the open family preview and selection mounted while clearing an unmatched search after cache eviction', async () => {
    let rootLoads = 0;
    let resolveRootReload!: (value: unknown) => void;
    const rootReloadPromise = new Promise((resolve) => {
      resolveRootReload = resolve;
    });

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string }) => {
        if (path === `${previewPath}/revoke` && init?.method === 'POST') {
          return { revoked: true };
        }
        if (path.startsWith(previewPath)) {
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                source_id: '8b000000-0000-4000-8000-0000000001c1',
                title: 'Selected Report',
              }),
              previewItem({
                digest: digest2,
                kind: 'metric',
                release_id: releaseInvoiceId,
                release_state: 'published',
                source_id: '8b000000-0000-4000-8000-0000000001c2',
                title: 'Withdrawable Mark',
              }),
            ],
            page: { limit: 100, offset: 0, total: 2 },
            usage: {
              learning: 1,
              learningMax: 50,
              invoices: 0,
              invoicesMax: 50,
            },
          };
        }
        const params = new URL(path, 'https://example.test').searchParams;
        if (params.get('q') === 'zzz') {
          return {
            families: [],
            page: { limit: 50, offset: 0, total: 0 },
          };
        }
        rootLoads += 1;
        if (rootLoads > 1) return rootReloadPromise;
        return {
          families: [familyRow({ child_name: 'Sam' })],
          page: { limit: 50, offset: 0, total: 50 },
        };
      }
    );

    renderClientWithRetryDefaults();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Selected Report')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'search_label' }), {
      target: { value: 'zzz' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    expect(await screen.findByText('no_search_results')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^withdraw_item:/ }));
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('withdrawn')
    );

    const [selectedCheck] = screen.getAllByRole('checkbox');
    fireEvent.click(selectedCheck as HTMLElement);
    expect(selectedCheck).toBeChecked();

    fireEvent.change(screen.getByRole('textbox', { name: 'search_label' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'search' }));

    await waitFor(() => expect(rootLoads).toBe(2));
    expect(
      await screen.findByRole('status', { name: 'loading' })
    ).toBeInTheDocument();
    expect(screen.queryByText('no_families')).toBeNull();
    expect(screen.queryByText('no_search_results')).toBeNull();
    expect(screen.getByText('Selected Report')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')[0]).toBeChecked();

    resolveRootReload({
      families: [familyRow({ child_name: 'Sam' })],
      page: { limit: 50, offset: 0, total: 50 },
    });
    expect(await screen.findByText('Sam')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox')[0]).toBeChecked();
  });

  it('shows loading and hides out-of-range pagination while uncached page 1 reloads after a bounce', async () => {
    let familiesShrank = false;
    let familiesPage1Reloads = 0;
    let resolveFamiliesPage1!: (value: unknown) => void;
    const familiesPage1Promise = new Promise((resolve) => {
      resolveFamiliesPage1 = resolve;
    });

    mocks.json.mockImplementation(async (path: string) => {
      const params = new URL(path, 'https://example.test').searchParams;
      const offset = Number(params.get('offset') ?? 0);
      if (offset === 100 && familiesShrank) {
        return {
          families: [],
          page: { limit: 50, offset: 100, total: 100 },
        };
      }
      if (offset === 0 && familiesShrank) {
        familiesPage1Reloads += 1;
        return familiesPage1Promise;
      }
      return {
        families: [familyRow({ child_name: `Families Page ${offset}` })],
        page: { limit: 50, offset, total: 120 },
      };
    });

    const familiesView = renderClientWithRetryDefaults();
    expect(await screen.findByText('Families Page 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(await screen.findByText('Families Page 50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(await screen.findByText('Families Page 100')).toBeInTheDocument();

    familiesView.client.removeQueries({
      queryKey: ['parent-portal', wsId, 'families'],
      type: 'inactive',
    });
    familiesShrank = true;
    void familiesView.client.invalidateQueries({
      queryKey: ['parent-portal', wsId, 'families'],
    });

    await waitFor(() => expect(familiesPage1Reloads).toBe(1));
    expect(
      await screen.findByRole('status', { name: 'loading' })
    ).toBeInTheDocument();
    expect(screen.queryByText('no_search_results')).toBeNull();
    expect(screen.queryByText('no_families')).toBeNull();
    expect(screen.queryByText(/page_status:\{"page":3,"pages":2/u)).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();

    resolveFamiliesPage1({
      families: [familyRow({ child_name: 'Families Page 1 Reloaded' })],
      page: { limit: 50, offset: 0, total: 100 },
    });
    expect(
      await screen.findByText('Families Page 1 Reloaded')
    ).toBeInTheDocument();
    expect(
      screen.getByText('page_status:{"page":1,"pages":2,"total":100}')
    ).toBeInTheDocument();
    familiesView.unmount();

    vi.clearAllMocks();
    let previewShrank = false;
    let previewPage1Reloads = 0;
    let resolvePreviewPage1!: (value: unknown) => void;
    const previewPage1Promise = new Promise((resolve) => {
      resolvePreviewPage1 = resolve;
    });
    const usage = {
      learning: 2,
      learningMax: 50,
      invoices: 1,
      invoicesMax: 50,
    };

    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(previewPath)) {
        const params = new URL(path, 'https://example.test').searchParams;
        const offset = Number(params.get('offset') ?? 0);
        if (offset === 200 && previewShrank) {
          return {
            canViewInvoices: true,
            items: [],
            page: { limit: 100, offset: 200, total: 200 },
            usage,
          };
        }
        if (offset === 0 && previewShrank) {
          previewPage1Reloads += 1;
          return previewPage1Promise;
        }
        const suffix = String(offset).padStart(3, '0');
        return {
          canViewInvoices: true,
          items: [
            previewItem({
              source_id: `8b000000-0000-4000-8000-000000001${suffix}`,
              title: `Preview Offset ${offset}`,
            }),
          ],
          page: { limit: 100, offset, total: 250 },
          usage,
        };
      }
      return {
        families: [familyRow()],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });

    const previewView = renderClientWithRetryDefaults();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Preview Offset 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(await screen.findByText('Preview Offset 100')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(await screen.findByText('Preview Offset 200')).toBeInTheDocument();

    previewView.client.removeQueries({
      queryKey: ['parent-portal', wsId, 'preview'],
      type: 'inactive',
    });
    previewShrank = true;
    void previewView.client.invalidateQueries({
      queryKey: ['parent-portal', wsId, 'preview'],
    });

    await waitFor(() => expect(previewPage1Reloads).toBe(1));
    expect(
      await screen.findByRole('status', { name: 'loading' })
    ).toBeInTheDocument();
    expect(screen.queryByText('no_items')).toBeNull();
    expect(screen.queryByText(/page_status:\{"page":3,"pages":2/u)).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'pagination' })).toBeNull();

    resolvePreviewPage1({
      canViewInvoices: true,
      items: [previewItem({ title: 'Preview Page 1 Reloaded' })],
      page: { limit: 100, offset: 0, total: 200 },
      usage,
    });
    expect(
      await screen.findByText('Preview Page 1 Reloaded')
    ).toBeInTheDocument();
    expect(
      screen.getByText('page_status:{"page":1,"pages":2,"total":200}')
    ).toBeInTheDocument();
  });
});
