/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  wsId,
  verificationId,
  digest2,
  releaseInvoiceId,
  renderClient,
  renderClientWithRetryDefaults,
  familiesPath,
  previewPath,
  familyRow,
  previewItem,
} from './parent-portal-client.fixtures';

describe('ParentPortalClient paging, eligibility and capacity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the open family preview mounted when an out-of-range families page bounces back to page 1', async () => {
    const secondVerification = '8b000000-0000-4000-8000-0000000000f1';
    const secondPreviewPath = `/api/v1/workspaces/${wsId}/parent-portal/families/${secondVerification}`;
    let page2Removed = false;
    let outOfRangeFetched = false;

    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(secondPreviewPath)) {
        return {
          canViewInvoices: true,
          items: [
            previewItem({
              source_id: '8b000000-0000-4000-8000-0000000000f2',
              title: 'Open Family Report',
            }),
          ],
          page: { limit: 100, offset: 0, total: 1 },
          usage: { learning: 1, learningMax: 50, invoices: 0, invoicesMax: 50 },
        };
      }
      const params = new URL(path, 'https://example.test').searchParams;
      if (params.get('offset') === '50') {
        if (page2Removed) {
          outOfRangeFetched = true;
          return {
            families: [],
            page: { limit: 50, offset: 50, total: 50 },
          };
        }
        return {
          families: [
            familyRow({
              child_name: 'Page 2 Student',
              link_id: '8b000000-0000-4000-8000-0000000000f3',
              verification_id: secondVerification,
            }),
          ],
          page: { limit: 50, offset: 50, total: 51 },
        };
      }
      return {
        families: [familyRow({ child_name: 'Page 1 Student' })],
        page: { limit: 50, offset: 0, total: page2Removed ? 50 : 51 },
      };
    });

    const { client } = renderClient();

    expect(await screen.findByText('Page 1 Student')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    expect(await screen.findByText('Page 2 Student')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect(await screen.findByText('Open Family Report')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(screen.getByRole('checkbox')).toBeChecked();

    page2Removed = true;
    await client.invalidateQueries({
      queryKey: ['parent-portal', wsId, 'families'],
    });

    expect(await screen.findByText('Page 1 Student')).toBeInTheDocument();
    expect(outOfRangeFetched).toBe(true);
    expect(screen.queryByText('no_families')).toBeNull();
    expect(screen.getByText('Open Family Report')).toBeInTheDocument();
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('keeps the capacity bar visible on empty preview filters and bounces out-of-range preview slices to page 1', async () => {
    const requests: string[] = [];
    let outOfRangePreviewReturned = false;
    mocks.json.mockImplementation(async (path: string) => {
      requests.push(path);
      if (path.startsWith(previewPath)) {
        const params = new URL(path, 'https://example.test').searchParams;
        if (params.get('kind') === 'report') {
          return {
            canViewInvoices: false,
            items: [],
            page: { limit: 100, offset: 0, total: 0 },
            usage: {
              learning: 50,
              learningMax: 50,
              invoices: null,
              invoicesMax: 50,
            },
          };
        }
        if (params.get('offset') === '100') {
          outOfRangePreviewReturned = true;
          return {
            canViewInvoices: false,
            items: [],
            page: { limit: 100, offset: 100, total: 100 },
            usage: {
              learning: 50,
              learningMax: 50,
              invoices: null,
              invoicesMax: 50,
            },
          };
        }
        return {
          canViewInvoices: false,
          items: [
            previewItem({
              kind: 'attempt',
              source_id: '8b000000-0000-4000-8000-0000000000f4',
              title: 'Quiz 1',
            }),
          ],
          page: { limit: 100, offset: 0, total: 150 },
          usage: {
            learning: 50,
            learningMax: 50,
            invoices: null,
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
    expect(await screen.findByText('Quiz 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'kind.report' }));
    expect(await screen.findByText('no_items')).toBeInTheDocument();
    expect(
      screen.getByText('capacity_learning:{"learning":50,"learningMax":50}')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'kind.invoice' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'all_kinds' }));
    expect(await screen.findByText('Quiz 1')).toBeInTheDocument();
    // Paging stays locked until the refetch for the new filter settles.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'next_page' })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole('button', { name: 'next_page' }));
    await waitFor(() =>
      expect(requests).toContain(`${previewPath}?offset=100`)
    );
    await waitFor(() => expect(outOfRangePreviewReturned).toBe(true));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'previous_page' })
      ).toBeDisabled()
    );
    expect(await screen.findByText('Quiz 1')).toBeInTheDocument();
    expect(
      screen.getByText('capacity_learning:{"learning":50,"learningMax":50}')
    ).toBeInTheDocument();
  });

  it('shows a missing/revoked family recovery state on 404 preview and refreshes the family list', async () => {
    let revokedElsewhere = false;
    let familyLoads = 0;

    mocks.json.mockImplementation(async (path: string) => {
      if (path.startsWith(previewPath)) {
        if (revokedElsewhere) {
          throw { status: 404 };
        }
        return {
          canViewInvoices: true,
          items: [previewItem({ title: 'Active Item' })],
          page: { limit: 100, offset: 0, total: 1 },
          usage: { learning: 0, learningMax: 50, invoices: 0, invoicesMax: 50 },
        };
      }
      familyLoads += 1;
      return {
        families: [
          familyRow(
            revokedElsewhere
              ? {
                  active_releases: 0,
                  revoked_at: '2026-12-13T10:00:00Z',
                }
              : {}
          ),
        ],
        page: { limit: 50, offset: 0, total: 1 },
      };
    });

    renderClient();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Active Item')).toBeInTheDocument();

    revokedElsewhere = true;
    fireEvent.click(screen.getByRole('button', { name: 'kind.report' }));

    expect(await screen.findByText('family_not_found')).toBeInTheDocument();
    expect(screen.queryByText('no_items')).toBeNull();
    expect(screen.queryByRole('button', { name: 'revoke_family' })).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'reverify' })
    ).toBeInTheDocument();

    const loadsBeforeRefresh = familyLoads;
    fireEvent.click(screen.getByRole('button', { name: 'refresh_families' }));
    expect(await screen.findByText('pick_family')).toBeInTheDocument();
    await waitFor(() =>
      expect(familyLoads).toBeGreaterThan(loadsBeforeRefresh)
    );
  });

  it('recovers cleanly when revoke or withdraw receives 404 for an already-revoked family or item', async () => {
    let familyRevoked = false;

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string; body?: string }) => {
        if (path === `${previewPath}/revoke` && init?.method === 'POST') {
          throw { status: 404 };
        }
        if (path.startsWith(previewPath)) {
          if (familyRevoked) {
            throw { status: 404 };
          }
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                release_id: releaseInvoiceId,
                release_state: 'published',
                title: 'Shared Report',
              }),
            ],
            page: { limit: 100, offset: 0, total: 1 },
            usage: {
              learning: 1,
              learningMax: 50,
              invoices: 0,
              invoicesMax: 50,
            },
          };
        }
        return {
          families: [
            familyRow(
              familyRevoked
                ? {
                    active_releases: 0,
                    revoked_at: '2026-12-13T10:00:00Z',
                  }
                : {}
            ),
          ],
          page: { limit: 50, offset: 0, total: 1 },
        };
      }
    );

    renderClient();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Shared Report')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^withdraw_item:/ }));
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('item_not_found')
    );

    familyRevoked = true;
    fireEvent.click(screen.getByRole('button', { name: 'revoke_family' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'confirm_revoke_family' })
    );
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('family_not_found')
    );
    expect(await screen.findByText('pick_family')).toBeInTheDocument();
  });

  it('closes a revoked family before refreshing under production retry defaults and locks actions while revoke is pending', async () => {
    let familyRevoked = false;
    let previewCallsAfterRevoke = 0;
    let revokePosts = 0;
    let resolveRevoke!: (value: unknown) => void;
    const revokePromise = new Promise((resolve) => {
      resolveRevoke = resolve;
    });

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string; body?: string }) => {
        if (path === `${previewPath}/revoke` && init?.method === 'POST') {
          revokePosts += 1;
          return revokePromise;
        }
        if (path.startsWith(previewPath)) {
          if (familyRevoked) {
            previewCallsAfterRevoke += 1;
            throw { status: 404 };
          }
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                source_id: '8b000000-0000-4000-8000-0000000001a1',
                title: 'Draft Report',
              }),
              previewItem({
                digest: digest2,
                kind: 'metric',
                release_id: releaseInvoiceId,
                release_state: 'published',
                source_id: '8b000000-0000-4000-8000-0000000001a2',
                title: 'Shared Mark',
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
        return {
          families: [
            familyRow(
              familyRevoked
                ? {
                    active_releases: 0,
                    revoked_at: '2026-12-13T10:00:00Z',
                  }
                : {}
            ),
          ],
          page: { limit: 50, offset: 0, total: 1 },
        };
      }
    );

    const { client } = renderClientWithRetryDefaults();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Draft Report')).toBeInTheDocument();

    const [draftCheck] = screen.getAllByRole('checkbox');
    fireEvent.click(draftCheck as HTMLElement);
    expect(draftCheck).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'revoke_family' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'confirm_revoke_family' })
    );

    await waitFor(() => expect(revokePosts).toBe(1));
    await waitFor(() => expect(draftCheck).toBeDisabled());
    const publishBtn = screen.getByRole('button', {
      name: 'publish_selected:{"count":1}',
    });
    const withdrawBtn = screen.getByRole('button', { name: /^withdraw_item:/ });
    expect(draftCheck).toBeDisabled();
    expect(publishBtn).toBeDisabled();
    expect(withdrawBtn).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'confirm_revoke_family' })
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'kind.report' })).toBeDisabled();

    fireEvent.click(draftCheck as HTMLElement);
    fireEvent.click(publishBtn);
    fireEvent.click(withdrawBtn);
    expect(mocks.json).not.toHaveBeenCalledWith(
      `${previewPath}/publish`,
      expect.anything()
    );
    expect(revokePosts).toBe(1);

    familyRevoked = true;
    resolveRevoke({ revoked: true });

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('family_revoked')
    );
    expect(await screen.findByText('pick_family')).toBeInTheDocument();
    expect(screen.queryByText('family_not_found')).toBeNull();
    expect(
      await screen.findByRole('button', { name: 'reverify' })
    ).toBeInTheDocument();
    expect(previewCallsAfterRevoke).toBe(0);
    expect(
      client.getQueryCache().findAll({
        queryKey: ['parent-portal', wsId, 'preview', verificationId],
      })
    ).toHaveLength(0);
  });

  it('avoids 404 retries and stale actions on concurrent revocation and switches cleanly when verifying another family', async () => {
    const secondLinkId = '8b000000-0000-4000-8000-0000000001b0';
    const secondVerification = '8b000000-0000-4000-8000-0000000001b1';
    const secondPreviewPath = `${familiesPath}/${secondVerification}`;
    let familyRevoked = false;
    let secondVerified = false;
    let postRevokePreviewCalls = 0;
    let secondPreviewCalls = 0;
    let rejectPreviewRefresh!: (reason: unknown) => void;
    const previewRefreshPromise = new Promise((_, reject) => {
      rejectPreviewRefresh = reject;
    });

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string; body?: string }) => {
        if (path === familiesPath && init?.method === 'POST') {
          secondVerified = true;
          return { verificationId: secondVerification };
        }
        if (path === `${previewPath}/publish` && init?.method === 'POST') {
          familyRevoked = true;
          throw { status: 404 };
        }
        if (path.startsWith(secondPreviewPath)) {
          secondPreviewCalls += 1;
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                source_id: '8b000000-0000-4000-8000-0000000001b2',
                title: 'Second Family Item',
              }),
            ],
            page: { limit: 100, offset: 0, total: 1 },
            usage: {
              learning: 0,
              learningMax: 50,
              invoices: 0,
              invoicesMax: 50,
            },
          };
        }
        if (path.startsWith(previewPath)) {
          if (familyRevoked) {
            postRevokePreviewCalls += 1;
            return previewRefreshPromise;
          }
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                source_id: '8b000000-0000-4000-8000-0000000001b3',
                title: 'First Family Draft',
              }),
              previewItem({
                digest: digest2,
                kind: 'metric',
                release_id: releaseInvoiceId,
                release_state: 'published',
                source_id: '8b000000-0000-4000-8000-0000000001b4',
                title: 'First Family Shared',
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
        return {
          families: [
            familyRow(
              familyRevoked
                ? {
                    active_releases: 0,
                    revoked_at: '2026-12-13T10:00:00Z',
                  }
                : {}
            ),
            familyRow({
              active_releases: 0,
              child_name: 'Linh',
              link_id: secondLinkId,
              verification_id: secondVerified ? secondVerification : null,
              verified_at: secondVerified ? '2026-12-13T10:05:00Z' : null,
            }),
          ],
          page: { limit: 50, offset: 0, total: 2 },
        };
      }
    );

    const first = renderClientWithRetryDefaults();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('First Family Draft')).toBeInTheDocument();

    const [draftCheck] = screen.getAllByRole('checkbox');
    fireEvent.click(draftCheck as HTMLElement);
    fireEvent.click(
      screen.getByRole('button', { name: 'publish_selected:{"count":1}' })
    );

    await waitFor(() => expect(postRevokePreviewCalls).toBe(1));
    const resetPublishBtn = await screen.findByRole('button', {
      name: 'publish_selected:{"count":0}',
    });
    expect(draftCheck).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /^withdraw_item:/ })
    ).toBeDisabled();
    expect(resetPublishBtn).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'revoke_family' })
    ).toBeDisabled();

    rejectPreviewRefresh({ status: 404 });

    expect(await screen.findByText('family_not_found')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('item_not_found')
    );
    expect(postRevokePreviewCalls).toBe(1);

    fireEvent.click(await screen.findByRole('button', { name: 'verify' }));
    expect(await screen.findByText('Second Family Item')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'open' })
    ).toBeInTheDocument();
    expect(postRevokePreviewCalls).toBe(1);
    expect(secondPreviewCalls).toBe(1);
    first.unmount();

    vi.clearAllMocks();
    let withdrawRevoked = false;
    let withdraw404PreviewCalls = 0;

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string }) => {
        if (path === `${previewPath}/revoke` && init?.method === 'POST') {
          withdrawRevoked = true;
          throw { status: 404 };
        }
        if (path.startsWith(previewPath)) {
          if (withdrawRevoked) {
            withdraw404PreviewCalls += 1;
            throw { status: 404 };
          }
          return {
            canViewInvoices: true,
            items: [
              previewItem({
                release_id: releaseInvoiceId,
                release_state: 'published',
                title: 'Shared Report',
              }),
            ],
            page: { limit: 100, offset: 0, total: 1 },
            usage: {
              learning: 1,
              learningMax: 50,
              invoices: 0,
              invoicesMax: 50,
            },
          };
        }
        return {
          families: [
            familyRow(
              withdrawRevoked
                ? {
                    active_releases: 0,
                    revoked_at: '2026-12-13T10:00:00Z',
                  }
                : {}
            ),
          ],
          page: { limit: 50, offset: 0, total: 1 },
        };
      }
    );

    renderClientWithRetryDefaults();
    fireEvent.click(await screen.findByRole('button', { name: 'open' }));
    expect(await screen.findByText('Shared Report')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^withdraw_item:/ }));
    expect(await screen.findByText('family_not_found')).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('item_not_found')
    );
    expect(withdraw404PreviewCalls).toBe(1);
  });
});
