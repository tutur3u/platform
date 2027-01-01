import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveDomain: vi.fn(),
  binding: vi.fn(),
  payload: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('@/lib/external-projects/access', () => ({
  resolveWorkspaceExternalProjectBinding: mocks.binding,
}));
vi.mock('@/lib/external-projects/store', () => ({
  buildWorkspaceExternalProjectDeliveryPayload: mocks.payload,
}));
vi.mock('./resolve', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./resolve')>()),
  resolveWorkspaceDomain: mocks.resolveDomain,
}));

const { handleWorkspaceDomainEdgeRequest } = await import('./edge-route');

const SECRET = 'e'.repeat(40);
const LOG_LINE = 'workspace-domains: site unavailable';
const call = (kind: 'resolve' | 'site', secret: string | null = SECRET) =>
  handleWorkspaceDomainEdgeRequest(
    new Request(
      'https://tuturuuu.com/api/v1/workspace-domains/site?host=example.com',
      { headers: secret ? { 'X-Workspace-Domains-Edge-Secret': secret } : {} }
    ),
    kind
  );

beforeEach(() => {
  vi.stubEnv('WORKSPACE_DOMAINS_EDGE_SECRET', SECRET);
  mocks.binding.mockResolvedValue({ enabled: true, canonical_project: {} });
  mocks.payload.mockResolvedValue({ revision: 'r1', collections: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('workspace domain edge routes', () => {
  it('is unavailable without a configured secret and rejects bad secrets', async () => {
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('WORKSPACE_DOMAINS_EDGE_SECRET', '');
    expect((await call('site')).status).toBe(503);
    vi.stubEnv('WORKSPACE_DOMAINS_EDGE_SECRET', SECRET);
    expect((await call('site', 'wrong')).status).toBe(401);
    expect((await call('resolve', null)).status).toBe(401);
    // One line each, without a secret; a call without the header adds none.
    expect(logged.mock.calls).toEqual([
      [LOG_LINE, { kind: 'site', reason: 'secret_missing', wsId: null }],
      [LOG_LINE, { kind: 'site', reason: 'secret_differs', wsId: null }],
    ]);
    expect(mocks.resolveDomain).not.toHaveBeenCalled();
  });

  it('returns 404 for hosts that are not active and entitled', async () => {
    mocks.resolveDomain.mockResolvedValue(null);
    expect((await call('site')).status).toBe(404);
    expect((await call('resolve')).status).toBe(404);
    expect(mocks.payload).not.toHaveBeenCalled();
  });

  it('serves published content only for an entitled domain', async () => {
    mocks.resolveDomain.mockResolvedValue({
      wsId: 'ws-1',
      name: 'Example Studio',
      avatarUrl: null,
      siteAvailable: true,
    });
    const response = await call('site');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      workspace: { wsId: 'ws-1' },
      revision: 'r1',
    });
    expect(mocks.payload).toHaveBeenCalledWith(
      expect.objectContaining({ includeDrafts: false, workspaceId: 'ws-1' }),
      expect.anything()
    );
  });

  it.each(['resolve', 'site'] as const)(
    'asks to try again when %s cannot read the binding',
    async (kind) => {
      using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      mocks.binding.mockRejectedValue(new Error('timeout'));
      mocks.resolveDomain.mockImplementation(
        async (
          _admin: unknown,
          _host: unknown,
          siteAvailable: (wsId: string) => Promise<boolean>,
          onWorkspace: (wsId: string) => void
        ) => {
          onWorkspace('ws-1');
          return { wsId: 'ws-1', siteAvailable: await siteAvailable('ws-1') };
        }
      );
      const response = await call(kind);
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('30');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(logged.mock.calls).toEqual([
        [
          LOG_LINE,
          { kind, reason: 'read_failed', wsId: 'ws-1', message: 'timeout' },
        ],
      ]);
    }
  );

  it.each(['resolve', 'site'] as const)(
    'asks to try again when %s cannot read the domain',
    async (kind) => {
      using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      mocks.resolveDomain.mockRejectedValue(new Error('domain not read'));
      const response = await call(kind);
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('30');
      expect(logged.mock.calls).toEqual([
        [
          LOG_LINE,
          {
            kind,
            reason: 'read_failed',
            wsId: null,
            message: 'domain not read',
          },
        ],
      ]);
      expect(mocks.payload).not.toHaveBeenCalled();
    }
  );

  it('names the workspace whose content cannot be built', async () => {
    using logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolveDomain.mockResolvedValue({
      wsId: 'ws-1',
      name: 'Example Studio',
      avatarUrl: null,
      siteAvailable: true,
    });
    mocks.payload.mockRejectedValue(new Error('broken block'));
    expect((await call('site')).status).toBe(503);
    expect(logged.mock.calls).toEqual([
      [
        LOG_LINE,
        {
          kind: 'site',
          reason: 'content_failed',
          wsId: 'ws-1',
          message: 'broken block',
        },
      ],
    ]);
  });
});
