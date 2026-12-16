import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeManager: vi.fn(),
  getSessionUser: vi.fn(),
  grant: vi.fn(),
  listAudit: vi.fn(),
  listGrants: vi.fn(),
  loadGrants: vi.fn(),
  lookupEmails: vi.fn(),
  record: vi.fn(),
  revoke: vi.fn(),
  sendInvite: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn(async () => undefined),
}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.getSessionUser,
}));
vi.mock('@tuturuuu/satellite/workspace-access', () => ({
  resolveSatelliteRequestActor: async () => {
    const user = await mocks.getSessionUser();
    return user ? { user } : null;
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: vi.fn(async () => null),
}));
vi.mock('@/lib/admin-access/manager', () => ({
  // Refusal auditing is covered by gate.test.ts and manager.test.ts.
  authorizeAdminAccessChange: (request: Request) =>
    mocks.authorizeManager(request),
  authorizeAdminAccessManager: mocks.authorizeManager,
  lookupAccountEmails: mocks.lookupEmails,
}));
vi.mock('@/lib/admin-access/invite', () => ({
  sendAdminAccessInvite: mocks.sendInvite,
}));
vi.mock('@/lib/admin-access/store', () => ({
  grantAdminAccess: mocks.grant,
  listAdminAccessAudit: mocks.listAudit,
  listAdminAccessGrants: mocks.listGrants,
  loadActiveAdminAccessGrants: mocks.loadGrants,
  recordAdminAccessEvent: mocks.record,
  revokeAdminAccess: mocks.revoke,
}));

import { DELETE } from './[grantId]/route';
import { GET as GET_AUDIT } from './audit/route';
import { GET, POST } from './route';

const ROOT = {
  ok: true,
  permissions: { containsPermission: () => true },
  user: { id: 'root-1' },
};
const DENIED = {
  ok: false,
  response: Response.json({ error: 'denied' }, { status: 403 }),
};
const GRANT_ROW = {
  can_write: false,
  created_at: '2026-12-16T10:00:00.000Z',
  email: 'auditor@example.com',
  expires_at: '2027-01-15T10:00:00.000Z',
  granted_by: 'root-1',
  id: '11111111-1111-4111-8111-111111111111',
  note: null,
  revoked_at: null,
  revoked_by: null,
  role: 'auditor',
  sections: ['billing', 'deployments'],
  user_id: null,
};

const post = (body: unknown) =>
  new Request('http://localhost/api/v1/infrastructure/admin-access', {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorizeManager.mockResolvedValue(ROOT);
  mocks.lookupEmails.mockResolvedValue(
    new Map([['root-1', 'root@example.com']])
  );
  mocks.getSessionUser.mockResolvedValue({ id: 'grantee-1' });
  mocks.loadGrants.mockResolvedValue([]);
  mocks.listAudit.mockResolvedValue([]);
});

describe('admin access management', () => {
  it('lists grants for a manager', async () => {
    mocks.listGrants.mockResolvedValue([GRANT_ROW]);
    const response = await GET(new Request('http://localhost/x'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.grants[0]).toMatchObject({
      email: 'auditor@example.com',
      grantedBy: 'root@example.com',
      linked: false,
      role: 'auditor',
    });
  });

  it.each([
    ['list', () => GET(new Request('http://localhost/x'))],
    [
      'grant',
      () =>
        POST(
          post({ email: 'a@example.com', role: 'staff', sections: ['billing'] })
        ),
    ],
    [
      'revoke',
      () =>
        DELETE(new Request('http://localhost/x', { method: 'DELETE' }), {
          params: Promise.resolve({ grantId: GRANT_ROW.id }),
        }),
    ],
  ])(
    'refuses a non-manager on %s, even one holding grants',
    async (_, call) => {
      mocks.authorizeManager.mockResolvedValue(DENIED);
      mocks.loadGrants.mockResolvedValue([
        {
          canWrite: true,
          email: 'staff@example.com',
          expiresAt: null,
          id: 'g',
          revokedAt: null,
          role: 'staff',
          sections: ['audit_logs', 'changelog'],
        },
      ]);
      expect((await call()).status).toBe(403);
      expect(mocks.grant).not.toHaveBeenCalled();
      expect(mocks.revoke).not.toHaveBeenCalled();
    }
  );

  it('grants an auditor with the 30-day default and sends the invite', async () => {
    mocks.grant.mockResolvedValue({ data: GRANT_ROW, error: null });
    mocks.sendInvite.mockResolvedValue('sent');
    const response = await POST(
      post({
        email: 'Auditor@example.com',
        role: 'auditor',
        sections: ['deployments', 'billing'],
        sendInvite: true,
      })
    );
    expect(response.status).toBe(201);
    expect(mocks.grant).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'root-1',
        canWrite: false,
        email: 'auditor@example.com',
        role: 'auditor',
        sections: ['billing', 'deployments'],
      })
    );
    const expiresAt = Date.parse(mocks.grant.mock.calls[0]?.[0].expiresAt);
    expect(expiresAt - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(30 * 86_400_000);
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'invite_sent', grantId: GRANT_ROW.id })
    );
    expect((await response.json()).invite).toBe('sent');
  });

  it('refuses an auditor with write access', async () => {
    const response = await POST(
      post({
        canWrite: true,
        email: 'a@example.com',
        role: 'auditor',
        sections: ['changelog'],
      })
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('auditor_write');
    expect(mocks.grant).not.toHaveBeenCalled();
  });

  it('reports an existing active grant as a conflict', async () => {
    mocks.grant.mockResolvedValue({ data: null, error: { code: '23505' } });
    const response = await POST(
      post({ email: 'a@example.com', role: 'staff', sections: ['billing'] })
    );
    expect(response.status).toBe(409);
  });

  it('revokes in one call and reports an unknown grant as 404', async () => {
    mocks.revoke.mockResolvedValueOnce({ ...GRANT_ROW, revoked_at: 'now' });
    const ok = await DELETE(
      new Request('http://localhost/x', { method: 'DELETE' }),
      {
        params: Promise.resolve({ grantId: GRANT_ROW.id }),
      }
    );
    expect(ok.status).toBe(200);
    expect(mocks.revoke).toHaveBeenCalledWith('root-1', GRANT_ROW.id);

    mocks.revoke.mockResolvedValueOnce(null);
    const missing = await DELETE(
      new Request('http://localhost/x', { method: 'DELETE' }),
      {
        params: Promise.resolve({ grantId: GRANT_ROW.id }),
      }
    );
    expect(missing.status).toBe(404);

    const malformed = await DELETE(
      new Request('http://localhost/x', { method: 'DELETE' }),
      {
        params: Promise.resolve({ grantId: 'not-a-uuid' }),
      }
    );
    expect(malformed.status).toBe(404);
  });
});

describe('admin access audit log', () => {
  const audit = () =>
    GET_AUDIT(
      new Request('http://localhost/api/v1/infrastructure/admin-access/audit')
    );

  it('is readable by a grantee holding the audit_logs section', async () => {
    mocks.authorizeManager.mockResolvedValue(DENIED);
    mocks.loadGrants.mockResolvedValue([
      {
        canWrite: false,
        email: 'auditor@example.com',
        expiresAt: null,
        id: 'g',
        revokedAt: null,
        role: 'auditor',
        sections: ['audit_logs'],
      },
    ]);
    mocks.listAudit.mockResolvedValue([
      {
        action: 'grant',
        actor_id: 'root-1',
        details: {
          email: 'x@example.com',
          sections: ['billing'],
          secret: 'never',
        },
        grant_id: 'g',
        id: 7,
        occurred_at: '2026-12-16T10:00:00.000Z',
        path: null,
        section: null,
      },
    ]);
    const response = await audit();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.events[0]).toMatchObject({
      actor: 'root@example.com',
      details: { email: 'x@example.com', sections: 'billing' },
    });
    expect(body.events[0].details).not.toHaveProperty('secret');
  });

  it('is denied to a grantee without the audit_logs section', async () => {
    mocks.authorizeManager.mockResolvedValue(DENIED);
    mocks.loadGrants.mockResolvedValue([
      {
        canWrite: false,
        email: 'auditor@example.com',
        expiresAt: null,
        id: 'g',
        revokedAt: null,
        role: 'auditor',
        sections: ['billing'],
      },
    ]);
    expect((await audit()).status).toBe(403);
    expect(mocks.listAudit).not.toHaveBeenCalled();
  });
});
