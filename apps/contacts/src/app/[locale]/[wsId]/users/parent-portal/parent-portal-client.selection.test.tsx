/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  familiesPath,
  familyRow,
  mocks,
  previewItem,
  previewPath,
  renderClientWithRetryDefaults,
  verificationId,
  wsId,
} from './parent-portal-client.fixtures';

const otherLinkId = '8b000000-0000-4000-8000-0000000002b1';
const otherVerificationId = '8b000000-0000-4000-8000-0000000002b2';
const otherPreviewPath = `${familiesPath}/${otherVerificationId}`;

function previewPage(title: string, sourceId: string) {
  return {
    canViewInvoices: true,
    items: [previewItem({ source_id: sourceId, title })],
    page: { limit: 100, offset: 0, total: 1 },
    usage: { learning: 1, learningMax: 50, invoices: 0, invoicesMax: 50 },
  };
}

describe('ParentPortalClient delayed whole-family revoke', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps another family open when a pending revoke of the previous family settles late', async () => {
    let familyRevoked = false;
    let revokedPreviewCalls = 0;
    let resolveRevoke!: (value: unknown) => void;
    const revokePromise = new Promise((resolve) => {
      resolveRevoke = resolve;
    });

    mocks.json.mockImplementation(
      async (path: string, init?: { method?: string }) => {
        if (path === `${previewPath}/revoke` && init?.method === 'POST') {
          return revokePromise;
        }
        if (path.startsWith(otherPreviewPath)) {
          return previewPage(
            'Family G Report',
            '8b000000-0000-4000-8000-0000000002b3'
          );
        }
        if (path.startsWith(previewPath)) {
          if (familyRevoked) {
            revokedPreviewCalls += 1;
            throw { status: 404 };
          }
          return previewPage(
            'Family F Report',
            '8b000000-0000-4000-8000-0000000002b4'
          );
        }
        return {
          families: [
            familyRow({
              child_name: 'Family F',
              ...(familyRevoked
                ? { active_releases: 0, revoked_at: '2026-12-13T10:00:00Z' }
                : {}),
            }),
            familyRow({
              child_name: 'Family G',
              link_id: otherLinkId,
              verification_id: otherVerificationId,
            }),
          ],
          page: { limit: 50, offset: 0, total: 2 },
        };
      }
    );

    const { client } = renderClientWithRetryDefaults({ retryDelay: 0 });
    expect(await screen.findByText('Family G')).toBeInTheDocument();
    const [openF] = screen.getAllByRole('button', { name: 'open' });
    fireEvent.click(openF as HTMLElement);
    expect(await screen.findByText('Family F Report')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'revoke_family' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'confirm_revoke_family' })
    );
    await waitFor(() =>
      expect(mocks.json).toHaveBeenCalledWith(
        `${previewPath}/revoke`,
        expect.objectContaining({ method: 'POST' })
      )
    );

    // Staff switch to Family G while Family F's revoke is still in flight.
    const [, openG] = screen.getAllByRole('button', { name: 'open' });
    fireEvent.click(openG as HTMLElement);
    expect(await screen.findByText('Family G Report')).toBeInTheDocument();
    expect(screen.queryByText('Family F Report')).toBeNull();

    familyRevoked = true;
    resolveRevoke({ revoked: true });

    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith('family_revoked')
    );
    expect(
      await screen.findByRole('button', { name: 'reverify' })
    ).toBeInTheDocument();
    expect(screen.getByText('Family G Report')).toBeInTheDocument();
    expect(screen.queryByText('pick_family')).toBeNull();
    expect(screen.queryByText('family_not_found')).toBeNull();
    expect(revokedPreviewCalls).toBe(0);
    expect(
      client.getQueryCache().findAll({
        queryKey: ['parent-portal', wsId, 'preview', verificationId],
      })
    ).toHaveLength(0);
    expect(
      client.getQueryCache().findAll({
        queryKey: ['parent-portal', wsId, 'preview', otherVerificationId],
      })
    ).not.toHaveLength(0);
  });
});
