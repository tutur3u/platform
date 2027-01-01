import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import { isValidEdgeSecret, resolveWorkspaceDomain } from './resolve';

const SECRET = 's'.repeat(40);

describe('isValidEdgeSecret', () => {
  it('requires a configured secret of adequate length and an exact match', () => {
    expect(isValidEdgeSecret(SECRET, SECRET)).toBe(true);
    expect(isValidEdgeSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(isValidEdgeSecret(null, SECRET)).toBe(false);
    expect(isValidEdgeSecret('short', 'short')).toBe(false);
    expect(isValidEdgeSecret(SECRET, undefined)).toBe(false);
  });
});

function fakeAdmin({
  domain,
  serving,
  workspace,
  failing,
}: {
  domain: unknown;
  serving: unknown;
  workspace: unknown;
  failing?: 'domain' | 'permission' | 'workspace';
}) {
  const result = (read: typeof failing, data: unknown) =>
    read === failing
      ? { data: null, error: { message: 'timeout' } }
      : { data, error: null };
  const query = (read: typeof failing, data: unknown) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => result(read, data),
    };
    return chain;
  };
  const from = vi.fn((table: string) =>
    table === 'workspace_domains'
      ? query('domain', domain)
      : query('workspace', workspace)
  );
  return {
    from,
    schema: () => ({ rpc: async () => result('permission', serving) }),
  } as unknown as TypedSupabaseClient;
}

const WORKSPACE = {
  id: 'ws-1',
  name: 'Example Studio',
  avatar_url: 'http://insecure.example/a.png',
  logo_url: 'https://cdn.example/logo.png',
  deleted: false,
};

describe('resolveWorkspaceDomain', () => {
  it('returns only public facts for an active, entitled domain', async () => {
    const admin = fakeAdmin({
      domain: { id: 'd1', ws_id: 'ws-1' },
      serving: true,
      workspace: WORKSPACE,
    });
    expect(
      await resolveWorkspaceDomain(
        admin,
        'Studio.Example:443',
        async () => true
      )
    ).toEqual({
      wsId: 'ws-1',
      name: 'Example Studio',
      avatarUrl: 'https://cdn.example/logo.png',
      siteAvailable: true,
    });
  });

  it('fails when it cannot tell whether the workspace has a site', async () => {
    await expect(
      resolveWorkspaceDomain(
        fakeAdmin({
          domain: { id: 'd1', ws_id: 'ws-1' },
          serving: true,
          workspace: WORKSPACE,
        }),
        'studio.example',
        async () => {
          throw new Error('timeout');
        }
      )
    ).rejects.toThrow('timeout');
  });

  it.each([
    { failing: 'domain', named: [] },
    { failing: 'permission', named: [['ws-1']] },
    { failing: 'workspace', named: [['ws-1']] },
  ] as const)(
    'fails when the $failing cannot be read',
    async ({ failing, named }) => {
      const onWorkspace = vi.fn();
      await expect(
        resolveWorkspaceDomain(
          fakeAdmin({
            domain: { id: 'd1', ws_id: 'ws-1' },
            serving: true,
            workspace: WORKSPACE,
            failing,
          }),
          'studio.example',
          async () => true,
          onWorkspace
        )
      ).rejects.toThrow(`${failing} not read: timeout`);
      expect(onWorkspace.mock.calls).toEqual(named);
    }
  );

  it.each([
    { name: 'missing', workspace: null },
    { name: 'deleted', workspace: { ...WORKSPACE, deleted: true } },
  ])('returns null for a $name workspace', async ({ workspace }) => {
    expect(
      await resolveWorkspaceDomain(
        fakeAdmin({
          domain: { id: 'd1', ws_id: 'ws-1' },
          serving: true,
          workspace,
        }),
        'studio.example',
        async () => true
      )
    ).toBeNull();
  });

  it('returns null for unknown, unentitled or unusable hosts', async () => {
    const site = async () => true;
    expect(
      await resolveWorkspaceDomain(
        fakeAdmin({ domain: null, serving: true, workspace: WORKSPACE }),
        'example.com',
        site
      )
    ).toBeNull();
    expect(
      await resolveWorkspaceDomain(
        fakeAdmin({
          domain: { id: 'd1', ws_id: 'ws-1' },
          serving: false,
          workspace: WORKSPACE,
        }),
        'example.com',
        site
      )
    ).toBeNull();
    expect(
      await resolveWorkspaceDomain(
        fakeAdmin({ domain: null, serving: true, workspace: WORKSPACE }),
        '[::1]',
        site
      )
    ).toBeNull();
  });
});
