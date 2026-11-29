import { randomUUID } from 'node:crypto';
import { collaborationPresenceId } from '@tuturuuu/realtime/core/opaque-ids';
import { signRealtimePayload } from '@tuturuuu/realtime/core/token';
import { docsRoomKey } from '@tuturuuu/realtime/documents';
import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createAdminClient: vi.fn(),
  authorize: vi.fn(),
  config: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError: Error,
  accountPrivateRpc: mocks.rpc,
}));
vi.mock('@/lib/documents/authorize', () => ({
  authorizeDocumentsRequest: mocks.authorize,
}));
vi.mock('@/lib/documents/realtime-config', () => ({
  docsRealtimeConfig: mocks.config,
  offerDocsRealtime: vi.fn().mockResolvedValue(true),
}));

afterEach(() => vi.unstubAllGlobals());

it('renews a current scoped ticket without reading or sending a seed', async () => {
  const scope = {
    workspace: randomUUID(),
    document: randomUUID(),
    epoch: randomUUID(),
  };
  const userId = randomUUID();
  const ticketSecret = randomUUID();
  const expiresAt = Date.now() + 600_000;
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  mocks.config.mockReturnValue({
    url: new URL('https://docs.example'),
    ticketSecret,
    serviceSecret: randomUUID(),
    expiresAt,
  });
  mocks.authorize.mockResolvedValue({ wsId: scope.workspace, userId });
  mocks.rpc.mockResolvedValue({
    epoch: scope.epoch,
    expiresAt: new Date(expiresAt).toISOString(),
  });
  const previous = signRealtimePayload(
    {
      ...scope,
      aud: 'tuturuuu.docs',
      role: 'manage_documents',
      actor: collaborationPresenceId(
        ticketSecret,
        `docs/${docsRoomKey(scope)}`,
        userId
      ),
      exp: Math.floor(Date.now() / 1000) + 15,
    },
    ticketSecret
  );
  const response = await POST(
    new Request('https://tuturuuu.com', {
      method: 'POST',
      headers: { 'x-docs-renewal': previous },
    }),
    {
      params: Promise.resolve({
        wsId: scope.workspace,
        documentId: scope.document,
      }),
    }
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ epoch: scope.epoch });
  expect(mocks.rpc).toHaveBeenCalledWith(
    'docs_realtime_claim',
    expect.objectContaining({
      p_seed: null,
      p_renew_epoch: scope.epoch,
    })
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
});
