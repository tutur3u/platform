import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  existing: { is_published: false } as { is_published: boolean },
  getPermissions: vi.fn(),
  inserts: [] as unknown[],
  loadGrants: vi.fn(),
  record: vi.fn(),
  updates: [] as { filters: [string, unknown][] }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: vi.fn(async () => ({ id: 'grantee-1' })),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  verifyWorkspaceMembershipType: vi.fn(async () => ({ error: null })),
}));
vi.mock('../../../../../lib/admin-access/store', () => ({
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    from: () => ({
      insert: (row: unknown) => {
        mocks.inserts.push(row);
        return {
          select: () => ({
            single: async () => ({ data: { id: 'entry-1' }, error: null }),
          }),
        };
      },
      select: () => ({
        eq: () => ({
          single: async () => ({ data: mocks.existing, error: null }),
        }),
      }),
      update: () => {
        const entry = { filters: [] as [string, unknown][] };
        mocks.updates.push(entry);
        const builder = {
          eq: (column: string, value: unknown) => {
            entry.filters.push([column, value]);
            return builder;
          },
          select: () => ({
            single: async () => ({ data: { id: 'entry-1' }, error: null }),
          }),
        };
        return builder;
      },
    }),
  })),
}));

import { PUT } from './[id]/route';
import { POST } from './route';

const ENTRY = {
  category: 'feature',
  content: { type: 'doc', content: [] },
  slug: 'new-thing',
  title: 'New thing',
};

function grantee(
  role: 'auditor' | 'staff',
  canWrite: boolean,
  sections: string[] = ['changelog']
) {
  mocks.loadGrants.mockResolvedValue([
    {
      canWrite,
      email: 'person@example.com',
      expiresAt: null,
      id: 'grant-1',
      revokedAt: null,
      role,
      sections,
    },
  ]);
}

const create = () =>
  POST(
    new Request('http://localhost/api/v1/infrastructure/changelog', {
      body: JSON.stringify(ENTRY),
      headers: { origin: 'http://localhost' },
      method: 'POST',
    })
  );
const edit = () =>
  PUT(
    new Request('http://localhost/api/v1/infrastructure/changelog/entry-1', {
      body: JSON.stringify({ title: 'Edited' }),
      headers: { origin: 'http://localhost' },
      method: 'PUT',
    }),
    { params: Promise.resolve({ id: 'entry-1' }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inserts.length = 0;
  mocks.updates.length = 0;
  mocks.existing = { is_published: false };
  mocks.getPermissions.mockResolvedValue({ containsPermission: () => false });
  mocks.loadGrants.mockResolvedValue([]);
});

describe('changelog writes through an access grant', () => {
  it('refuses an auditor write and records it', async () => {
    grantee('auditor', false);
    expect((await create()).status).toBe(403);
    expect(mocks.inserts).toHaveLength(0);
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'write_denied',
        actorId: 'grantee-1',
        path: '/api/v1/infrastructure/changelog',
        section: 'changelog',
      })
    );
  });

  it('records a refused write by a grantee without the changelog section', async () => {
    grantee('auditor', false, ['deployments', 'audit_logs', 'billing']);
    expect((await create()).status).toBe(403);
    expect((await edit()).status).toBe(403);
    expect(mocks.inserts).toHaveLength(0);
    expect(mocks.updates).toHaveLength(0);
    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'write_denied',
        grantId: 'grant-1',
        section: 'changelog',
      })
    );
  });

  it('refuses a staff grant without write access', async () => {
    grantee('staff', false);
    expect((await edit()).status).toBe(403);
    expect(mocks.updates).toHaveLength(0);
  });

  it('refuses an account with no grant', async () => {
    expect((await create()).status).toBe(403);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('lets staff create a draft', async () => {
    grantee('staff', true);
    expect((await create()).status).toBe(201);
    expect(mocks.inserts).toHaveLength(1);
  });

  it('lets staff edit a draft, only while it stays unpublished', async () => {
    grantee('staff', true);
    expect((await edit()).status).toBe(200);
    expect(mocks.updates[0]?.filters).toContainEqual(['is_published', false]);
  });

  it('refuses a staff edit of a published entry', async () => {
    grantee('staff', true);
    mocks.existing = { is_published: true };
    expect((await edit()).status).toBe(403);
    expect(mocks.updates).toHaveLength(0);
  });

  it('keeps root editors unrestricted', async () => {
    mocks.getPermissions.mockResolvedValue({
      containsPermission: (id: string) => id === 'manage_changelog',
    });
    mocks.existing = { is_published: true };
    expect((await edit()).status).toBe(200);
    expect(mocks.updates[0]?.filters).not.toContainEqual([
      'is_published',
      false,
    ]);
    expect(mocks.loadGrants).not.toHaveBeenCalled();
  });
});
