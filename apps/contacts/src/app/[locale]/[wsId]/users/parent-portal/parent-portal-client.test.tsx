/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  wsId,
  linkId,
  verificationId,
  metricId,
  invoiceId,
  releaseInvoiceId,
  digest1,
  digest2,
  renderClient,
  familiesPath,
  previewPath,
  readyToPublish,
  familyRow,
  previewItem,
} from './parent-portal-client.fixtures';

vi.mock('@/lib/education-extras', () => ({
  CONTACTS_EDUCATION_EXTRAS: true,
}));

describe('ParentPortalClient staff flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifies a guardian, defaults checkboxes unticked, handles 409 stale, republishes, withdraws, and requires confirm to revoke', async () => {
    let verified = false;
    let familyRevoked = false;
    let previewCallsAfterRevoke = 0;
    let staleOnce = true;
    const items = [
      {
        kind: 'metric' as const,
        source_id: metricId,
        title: 'Homework Mark',
        grade: '8',
        amount: null,
        paid_amount: null,
        currency: null,
        digest: digest1,
        release_id: null,
        release_state: 'unpublished' as const,
        published_at: null,
      },
      {
        kind: 'invoice' as const,
        invoice_created_at: '2026-12-12T20:00:00Z',
        source_id: invoiceId,
        title: null,
        grade: null,
        amount: '150000',
        paid_amount: '150000',
        currency: 'VND',
        digest: digest2,
        release_id: releaseInvoiceId,
        release_state: 'changed' as const,
        published_at: '2026-12-13T08:00:00Z',
      },
    ];

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string; body?: string }) => {
        if (
          path === `/api/v1/workspaces/${wsId}/parent-portal/families` &&
          init?.method !== 'POST'
        ) {
          return {
            families: [
              {
                link_id: linkId,
                contact_id: '8b000000-0000-4000-8000-000000000010',
                child_name: 'Sam',
                parent_name: 'Alex',
                accepted_at: '2026-12-13T08:00:00Z',
                verification_id: verified ? verificationId : null,
                verified_at: verified ? '2026-12-13T08:01:00Z' : null,
                revoked_at: familyRevoked ? '2026-12-13T10:00:00Z' : null,
                active_releases: verified && !familyRevoked ? 1 : 0,
              },
            ],
          };
        }
        if (
          path === `/api/v1/workspaces/${wsId}/parent-portal/families` &&
          init?.method === 'POST'
        ) {
          verified = true;
          return { verificationId };
        }
        if (
          path ===
          `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}`
        ) {
          if (familyRevoked) {
            previewCallsAfterRevoke += 1;
            throw { status: 404 };
          }
          return { items: [...items] };
        }
        if (
          path ===
          `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}/publish`
        ) {
          if (staleOnce) {
            staleOnce = false;
            throw { status: 409 };
          }
          const body = JSON.parse(init?.body ?? '{}');
          return { published: body.items.length };
        }
        if (
          path ===
          `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}/revoke`
        ) {
          const body = JSON.parse(init?.body ?? 'null') as {
            scope?: string;
          };
          if (body.scope === 'family') {
            familyRevoked = true;
          }
          return { revoked: true };
        }
        throw new Error(`unexpected request ${path}`);
      }
    );

    renderClient();

    // 1. Verify guardian opens preview.
    const verifyBtn = await screen.findByRole('button', { name: 'verify' });
    fireEvent.click(verifyBtn);

    const checkboxes = await screen.findAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(screen.getByText(invoiceId)).toBeInTheDocument();
    // Viewer's locale (mocked 'vi'), on the centre's calendar day.
    expect(screen.getByText(/13 thg 12,? 2026/u)).toBeInTheDocument();
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();

    const publishBtn = screen.getByRole('button', {
      name: 'publish_selected:{"count":0}',
    });
    expect(publishBtn).toBeDisabled();

    // 2. Tick the changed invoice; first publish hits 409 stale and clears selection.
    fireEvent.click(checkboxes[1] as HTMLElement);
    fireEvent.click(await readyToPublish(1));

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('preview_stale');
    });
    expect(checkboxes[1]).not.toBeChecked();

    // 3. Tick unpublished metric and publish cleanly with exact digest.
    fireEvent.click(checkboxes[0] as HTMLElement);
    fireEvent.click(
      screen.getByRole('button', { name: 'publish_selected:{"count":1}' })
    );
    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith('published:{"count":1}');
    });
    expect(mocks.json).toHaveBeenCalledWith(
      `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}/publish`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          items: [{ kind: 'metric', id: metricId, digest: digest1 }],
        }),
      })
    );

    // Each row's checkbox and withdraw button name the row they act on.
    for (const control of screen.getAllByRole('checkbox')) {
      expect(control.getAttribute('aria-label')).toMatch(
        /^select_item:\{"item":".+"\}$/u
      );
    }
    expect(
      screen
        .getByRole('button', { name: /^withdraw_item:/ })
        .getAttribute('aria-label')
    ).toMatch(/^withdraw_item:\{"item":"invoice_line:/u);

    // 4. Withdraw single release sends releaseId.
    fireEvent.click(screen.getByRole('button', { name: /^withdraw_item:/ }));
    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith('withdrawn');
    });
    expect(mocks.json).toHaveBeenCalledWith(
      `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}/revoke`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ releaseId: releaseInvoiceId }),
      })
    );

    // 5. Revoke family requires explicit confirmation, then names its scope.
    fireEvent.click(screen.getByRole('button', { name: 'revoke_family' }));
    const confirmBtn = screen.getByRole('button', {
      name: 'confirm_revoke_family',
    });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith('family_revoked');
    });
    expect(mocks.json).toHaveBeenCalledWith(
      `/api/v1/workspaces/${wsId}/parent-portal/families/${verificationId}/revoke`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ scope: 'family' }),
      })
    );
    expect(await screen.findByText('pick_family')).toBeInTheDocument();
    expect(screen.queryByText('family_not_found')).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'reverify' })
    ).toBeInTheDocument();
    expect(previewCallsAfterRevoke).toBe(0);
  });
});

describe('ParentPortalClient paging, eligibility and capacity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pages and searches families, resetting to the first page on search', async () => {
    const requests: string[] = [];
    mocks.json.mockImplementation(async (path: string) => {
      requests.push(path);
      const params = new URL(path, 'https://example.test').searchParams;
      const offset = Number(params.get('offset') ?? 0);
      const q = params.get('q');
      return {
        families: [
          familyRow({ child_name: q ? `Match ${q}` : `Page ${offset}` }),
        ],
        page: { limit: 50, offset, total: q ? 1 : 120 },
      };
    });
    renderClient();

    expect(
      await screen.findByText('page_status:{"page":1,"pages":3,"total":120}')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'previous_page' })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(
      await screen.findByText('page_status:{"page":2,"pages":3,"total":120}')
    ).toBeInTheDocument();
    expect(requests).toContain(`${familiesPath}?offset=50`);

    fireEvent.change(screen.getByRole('textbox', { name: 'search_label' }), {
      target: { value: ' Mia ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'search' }));
    expect(await screen.findByText('Match Mia')).toBeInTheDocument();
    expect(requests).toContain(`${familiesPath}?q=Mia`);
    expect(screen.queryByRole('button', { name: 'next_page' })).toBeNull();
  });

  it('counts hidden releases and blocks verifying a child the guardian could not read', async () => {
    mocks.json.mockResolvedValue({
      families: [
        familyRow({ hidden_releases: 2, eligible: false }),
        familyRow({
          link_id: '8b000000-0000-4000-8000-000000000020',
          child_name: 'Kim',
          verification_id: null,
          verified_at: null,
          active_releases: 0,
          eligible: false,
        }),
      ],
      page: { limit: 50, offset: 0, total: 2 },
    });
    renderClient();

    expect(
      await screen.findByText('shared_count:{"count":1}')
    ).toBeInTheDocument();
    expect(screen.getByText('hidden_count:{"count":2}')).toBeInTheDocument();
    expect(screen.getByText('ineligible')).toBeInTheDocument();
    expect(screen.getAllByText('ineligible_hint')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'verify' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'open' })).not.toBeDisabled();
  });

  it('says the portal is off instead of showing an empty workspace', async () => {
    mocks.json.mockRejectedValue({ status: 403, code: 'portal_disabled' });
    renderClient();
    expect(await screen.findByText('portal_disabled')).toBeInTheDocument();
    expect(screen.queryByText('no_families')).toBeNull();
  });

  it('lists unavailable releases for withdrawal only and stops ticking at the guardian cap', async () => {
    const requests: string[] = [];
    const unavailableRelease = '8b000000-0000-4000-8000-0000000000a1';
    mocks.json.mockImplementation(async (path: string) => {
      requests.push(path);
      if (path.startsWith(previewPath)) {
        return {
          items: [
            previewItem({
              result: 'Great progress',
              feedback: 'Well done',
              source_id: '8b000000-0000-4000-8000-0000000000b1',
            }),
            previewItem({
              kind: 'metric',
              title: 'Old mark',
              source_id: '8b000000-0000-4000-8000-0000000000b2',
              release_id: unavailableRelease,
              release_state: 'unavailable',
            }),
            previewItem({
              kind: 'attempt',
              title: 'Quiz',
              source_id: '8b000000-0000-4000-8000-0000000000b3',
              digest: digest2,
            }),
          ],
          page: { limit: 100, offset: 0, total: 250 },
          usage: {
            learning: 49,
            learningMax: 50,
            invoices: 3,
            invoicesMax: 50,
          },
        };
      }
      return {
        families: [familyRow()],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });
    renderClient();

    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'records.show' })
    );
    expect(await screen.findByText('Great progress')).toBeInTheDocument();
    expect(screen.getByText('Well done')).toBeInTheDocument();
    expect(
      screen.getByText(
        'capacity:{"learning":49,"learningMax":50,"invoices":3,"invoicesMax":50}'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('state.unavailable')).toBeInTheDocument();
    expect(screen.getByText('unavailable_hint')).toBeInTheDocument();

    // The unavailable item can be withdrawn but never ticked.
    const [report, unavailable, attempt] = screen.getAllByRole('checkbox');
    expect(unavailable).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^withdraw_item:/ }));
    await waitFor(() =>
      expect(mocks.json).toHaveBeenCalledWith(
        `${previewPath}/revoke`,
        expect.objectContaining({
          body: JSON.stringify({ releaseId: unavailableRelease }),
        })
      )
    );

    // One slot is left in the results list: ticking one fills it.
    expect(attempt).not.toBeDisabled();
    fireEvent.click(report as HTMLElement);
    expect(attempt).toBeDisabled();
    expect(screen.getByText('capacity_reached_learning')).toBeInTheDocument();
    fireEvent.click(report as HTMLElement);
    expect(attempt).not.toBeDisabled();

    // Paging and the type filter drop ticks and ask for the right slice.
    fireEvent.click(report as HTMLElement);
    expect(report).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    await waitFor(() =>
      expect(requests).toContain(`${previewPath}?offset=100`)
    );
    await waitFor(() =>
      expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked()
    );
    fireEvent.click(screen.getByRole('button', { name: 'kind.report' }));
    await waitFor(() =>
      expect(requests).toContain(`${previewPath}?kind=report`)
    );
  });

  it.each([
    ['verify', { verification_id: null, verified_at: null }],
    ['publish', {}],
  ])('says a colleague must %s an own family', async (step, change) => {
    mocks.json.mockImplementation(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') throw { status: 403, code: 'own_family' };
      if (path.startsWith(previewPath)) return { items: [previewItem()] };
      return {
        families: [familyRow(change)],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });
    renderClient();
    if (step === 'verify') {
      fireEvent.click(await screen.findByRole('button', { name: 'verify' }));
    } else {
      fireEvent.click(await screen.findByRole('button', { name: 'open' }));
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(await readyToPublish(1));
    }
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('own_family')
    );
    expect(mocks.toastError).not.toHaveBeenCalledWith('action_failed');
  });

  it.each([
    [409, 'guardian_limit'],
    [503, 'publication_unavailable'],
  ] as const)(
    'explains a refused publication (%s)',
    async (status, message) => {
      mocks.json.mockImplementation(async (path: string) => {
        if (path.endsWith('/publish')) {
          throw { status, code: status === 409 ? 'guardian_limit' : undefined };
        }
        if (path.startsWith(previewPath)) {
          return { items: [previewItem()] };
        }
        return {
          families: [familyRow()],
          page: { limit: 50, offset: 0, total: 1 },
        };
      });
      renderClient();

      fireEvent.click(await screen.findByRole('button', { name: 'open' }));
      fireEvent.click(await screen.findByRole('checkbox'));
      fireEvent.click(await readyToPublish(1));
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(message)
      );
      expect(mocks.toastError).not.toHaveBeenCalledWith('preview_stale');
    }
  );

  it('hides the invoice filter on non-empty and empty previews without view_invoices', async () => {
    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(previewPath)) {
        const params = new URL(path, 'https://example.test').searchParams;
        if (params.get('kind') === 'attempt') {
          return {
            items: [],
            page: { limit: 100, offset: 0, total: 0 },
            usage: null,
            canViewInvoices: false,
          };
        }
        return {
          items: [previewItem()],
          page: { limit: 100, offset: 0, total: 1 },
          usage: {
            learning: 1,
            learningMax: 50,
            invoices: null,
            invoicesMax: 50,
          },
          canViewInvoices: false,
        };
      }
      return {
        families: [familyRow({ active_releases: 0, hidden_releases: 0 })],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });
    renderClient();

    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('December Report')).toBeInTheDocument();
    expect(
      screen.getByText('capacity_learning:{"learning":1,"learningMax":50}')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'kind.attempt' }));
    expect(await screen.findByText('no_items')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();
  });

  it('fails closed on legacy empty previews without canViewInvoices and keeps the filter when permitted', async () => {
    let allowInvoices = false;
    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(previewPath)) {
        return allowInvoices
          ? {
              items: [],
              page: { limit: 100, offset: 0, total: 0 },
              usage: null,
              canViewInvoices: true,
            }
          : {
              items: [],
              page: { limit: 100, offset: 0, total: 0 },
              usage: null,
            };
      }
      return {
        families: [familyRow({ active_releases: 0, hidden_releases: 0 })],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });
    const first = renderClient();

    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('no_items')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();
    first.unmount();

    allowInvoices = true;
    renderClient();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('no_items')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'kind.invoice' })
    ).toBeInTheDocument();
  });
});
