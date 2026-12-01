import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  maybeSingle: vi.fn(),
  workspace: vi.fn(),
  upsert: vi.fn(),
  insert: vi.fn(),
  member: vi.fn(),
  deleteEq: vi.fn(),
  rpc: vi.fn(),
  getUserById: vi.fn(),
  session: vi.fn(),
  tables: [] as string[],
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn() };
});
vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: mocks.access,
}));
vi.mock('@/lib/api-auth', () => ({
  resolveSessionAuthContext: mocks.session,
}));
vi.mock('@/legacy-api-routes/v1/users/me/session-auth', () => ({
  CURRENT_USER_APP_SESSION_AUTH: {},
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({
    rpc: mocks.rpc,
    auth: { admin: { getUserById: mocks.getUserById } },
    from: (table: string) =>
      table === 'workspace_members'
        ? {
            select: () => ({
              eq: () => ({ eq: () => ({ maybeSingle: mocks.member }) }),
            }),
          }
        : { select: () => ({ eq: () => ({ maybeSingle: mocks.workspace }) }) },
    schema: (name: string) => ({
      from: (table: string) => {
        mocks.tables.push(`${name}.${table}`);
        return {
          select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }),
          upsert: mocks.upsert,
          insert: mocks.insert,
          delete: () => ({ eq: mocks.deleteEq }),
        };
      },
    }),
  })),
}));

import { GET, PUT } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const USER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const params = { params: Promise.resolve({ wsId: 'personal' }) };
const put = (body: unknown) =>
  PUT(
    new Request('http://localhost/api', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
    params
  );

describe('Mira audience attestation route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tables = [];
    mocks.access.mockResolvedValue({
      ok: true,
      user: { id: USER },
      permissions: { wsId: WS },
    });
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.workspace.mockResolvedValue({
      data: { creator_id: USER, deleted: false },
      error: null,
    });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.insert.mockResolvedValue({ error: null });
    mocks.member.mockResolvedValue({ data: { user_id: USER }, error: null });
    mocks.deleteEq.mockResolvedValue({ error: null });
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    mocks.getUserById.mockResolvedValue({ data: { user: null }, error: null });
    mocks.session.mockResolvedValue({
      ok: false,
      response: NextResponse.json({}, { status: 401 }),
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  it('requires workspace settings management for reads and writes', async () => {
    mocks.access.mockResolvedValue({
      ok: false,
      response: NextResponse.json({}, { status: 403 }),
    });
    expect(
      (await GET(new Request('http://localhost/api'), params)).status
    ).toBe(403);
    expect(
      (await put({ attested: true, termsVersion: '2026-11-29' })).status
    ).toBe(403);
    expect(mocks.access).toHaveBeenCalledWith(expect.any(Request), 'personal', [
      'manage_workspace_settings',
    ]);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('forbids a settings manager who is neither owner, admin nor staff from writing', async () => {
    mocks.workspace.mockResolvedValue({
      data: { creator_id: 'another-owner', deleted: false },
      error: null,
    });
    const read = await GET(new Request('http://localhost/api'), params);
    expect(read.status).toBe(200);
    // The settings UI renders the switch read-only from this flag instead of
    // offering a save that is refused.
    expect((await read.json()).canEdit).toBe(false);
    for (const attested of [true, false])
      expect((await put({ attested })).status).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.deleteEq).not.toHaveBeenCalled();
  });

  it('reports the stored attestation of the resolved workspace', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        ws_id: WS,
        audience: 'adults-only',
        attested_by: USER,
        terms_version: '2026-11-29',
        attested_at: '2026-11-20T00:00:00Z',
      },
      error: null,
    });
    const response = await GET(new Request('http://localhost/api'), params);
    expect(await response.json()).toEqual({
      attested: true,
      attestedAt: '2026-11-20T00:00:00Z',
      attestedByCurrentUser: true,
      attestedByRole: 'owner',
      canEdit: true,
      editRole: 'owner',
    });
    expect(mocks.tables).toEqual([
      'private.workspace_mira_audience_attestations',
    ]);
  });

  it('reports a declaration by someone no longer owner, admin or staff as unset', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        audience: 'adults-only',
        attested_by: 'other',
        terms_version: '2026-11-29',
        attested_at: '2026-11-20T00:00:00Z',
      },
      error: null,
    });
    const response = await GET(new Request('http://localhost/api'), params);
    expect(await response.json()).toEqual({
      attested: false,
      attestedAt: null,
      attestedByCurrentUser: false,
      attestedByRole: null,
      canEdit: true,
      editRole: 'owner',
    });
  });

  it('lets a current admin accept in their own name only after confirming', async () => {
    const ADMIN = 'b0a6b3b7-0d27-4b8b-9f7f-3c0d2b8f5a11';
    mocks.access.mockResolvedValue({
      ok: true,
      user: { id: ADMIN },
      permissions: { wsId: WS },
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect(
      (await put({ attested: true, termsVersion: '2026-11-29' })).status
    ).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
    const saved = await put({
      attested: true,
      termsVersion: '2026-11-29',
      confirmedByCaller: true,
    });
    expect(saved.status).toBe(200);
    expect(mocks.upsert.mock.calls[0]![0]).toMatchObject({
      attested_by: ADMIN,
    });
    expect(mocks.rpc).toHaveBeenCalledWith('has_workspace_permission', {
      p_ws_id: WS,
      p_user_id: ADMIN,
      p_permission: 'admin',
    });
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining('"role":"admin"')
    );
  });

  it('counts an acceptance by a current admin, and not after demotion', async () => {
    const ADMIN = 'b0a6b3b7-0d27-4b8b-9f7f-3c0d2b8f5a11';
    mocks.maybeSingle.mockResolvedValue({
      data: {
        audience: 'adults-only',
        attested_by: ADMIN,
        terms_version: '2026-11-29',
        attested_at: '2026-11-20T00:00:00Z',
      },
      error: null,
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    const read = async () =>
      (await GET(new Request('http://localhost/api'), params)).json();
    expect(await read()).toMatchObject({
      attested: true,
      attestedByRole: 'admin',
    });
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect(await read()).toMatchObject({ attested: false });
  });

  it('lets verified staff outside the workspace read and accept by workspace ID', async () => {
    const STAFF = 'c1d2e3f4-0d27-4b8b-9f7f-3c0d2b8f5a22';
    const staffParams = { params: Promise.resolve({ wsId: WS }) };
    mocks.access.mockResolvedValue({
      ok: false,
      response: NextResponse.json({}, { status: 403 }),
    });
    mocks.session.mockResolvedValue({ ok: true, user: { id: STAFF } });
    mocks.getUserById.mockResolvedValue({
      data: {
        user: {
          id: STAFF,
          email: 'ops@tuturuuu.com',
          email_confirmed_at: '2026-01-01T00:00:00Z',
          identities: [{ provider: 'email', identity_data: {} }],
        },
      },
      error: null,
    });
    const read = await GET(new Request('http://localhost/api'), staffParams);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      canEdit: true,
      editRole: 'staff',
    });
    const saved = await PUT(
      new Request('http://localhost/api', {
        method: 'PUT',
        body: JSON.stringify({
          attested: true,
          termsVersion: '2026-11-29',
          confirmedByCaller: true,
        }),
      }),
      staffParams
    );
    expect(saved.status).toBe(200);
    expect(mocks.upsert.mock.calls[0]![0]).toMatchObject({
      attested_by: STAFF,
    });
    // A slug never reaches the staff path.
    expect(
      (await GET(new Request('http://localhost/api'), params)).status
    ).toBe(403);
  });

  it('records the authenticated actor and server time, never request values', async () => {
    const before = Date.now();
    await put({
      attested: true,
      termsVersion: '2026-11-29',
      confirmedByCaller: true,
    });
    const [row, options] = mocks.upsert.mock.calls[0]!;
    expect(row).toMatchObject({
      ws_id: WS,
      audience: 'adults-only',
      attested_by: USER,
      terms_version: '2026-11-29',
    });
    expect(Date.parse(row.attested_at)).toBeGreaterThanOrEqual(before);
    expect(options).toEqual({ onConflict: 'ws_id' });
    for (const body of [
      { attested: true },
      { attested: true, termsVersion: 'obsolete' },
      { attested: true, termsVersion: '2026-11-29', attested_by: 'other' },
      { attested: 'true' },
      { attested: true, ws_id: 'other' },
      null,
    ]) {
      mocks.upsert.mockClear();
      expect((await put(body)).status).toBe(400);
      expect(mocks.upsert).not.toHaveBeenCalled();
    }
  });

  it('names a replaced recorder in the audit line even after they lost their role', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        audience: 'adults-only',
        attested_by: 'former-admin',
        terms_version: '2026-11-29',
        attested_at: '2026-11-20T00:00:00Z',
      },
      error: null,
    });
    await put({
      attested: true,
      termsVersion: '2026-11-29',
      confirmedByCaller: true,
    });
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining(
        '"previousActorId":"former-admin","previousRole":null'
      )
    );
  });

  it('requires the owner to confirm the declaration too', async () => {
    expect(
      (await put({ attested: true, termsVersion: '2026-11-29' })).status
    ).toBe(400);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('writes an append-only audit row before each change', async () => {
    await put({
      attested: true,
      termsVersion: '2026-11-29',
      confirmedByCaller: true,
    });
    await put({ attested: false });
    expect(mocks.tables).toContain('private.workspace_mira_audience_audit');
    expect(mocks.insert.mock.calls.map(([row]) => row)).toEqual([
      expect.objectContaining({
        ws_id: WS,
        actor_id: USER,
        actor_role: 'owner',
        attested: true,
        terms_version: '2026-11-29',
      }),
      expect.objectContaining({
        actor_id: USER,
        attested: false,
        terms_version: null,
      }),
    ]);
    expect(mocks.insert.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.upsert.mock.invocationCallOrder[0]!
    );
  });

  it('refuses the change when the previous recorder cannot be read', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: 'x' } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await put({ attested: false })).status).toBe(500);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.deleteEq).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('refuses the change when the audit write fails', async () => {
    mocks.insert.mockResolvedValue({ error: { code: '42501' } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      (
        await put({
          attested: true,
          termsVersion: '2026-11-29',
          confirmedByCaller: true,
        })
      ).status
    ).toBe(500);
    expect((await put({ attested: false })).status).toBe(500);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.deleteEq).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('still records the change before the audit table exists', async () => {
    mocks.insert.mockResolvedValue({ error: { code: 'PGRST205' } });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(
      (
        await put({
          attested: true,
          termsVersion: '2026-11-29',
          confirmedByCaller: true,
        })
      ).status
    ).toBe(200);
    expect(mocks.upsert).toHaveBeenCalled();
  });

  it('never counts an admin permission for an account that left', async () => {
    const ADMIN = 'b0a6b3b7-0d27-4b8b-9f7f-3c0d2b8f5a11';
    mocks.access.mockResolvedValue({
      ok: true,
      user: { id: ADMIN },
      permissions: { wsId: WS },
    });
    mocks.workspace.mockResolvedValue({
      data: { creator_id: 'another-owner', deleted: false },
      error: null,
    });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    mocks.member.mockResolvedValue({ data: null, error: null });
    expect(
      (
        await put({
          attested: true,
          termsVersion: '2026-11-29',
          confirmedByCaller: true,
        })
      ).status
    ).toBe(403);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('withdraws by deleting the workspace row', async () => {
    await put({ attested: false });
    expect(mocks.deleteEq).toHaveBeenCalledWith('ws_id', WS);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it('reports a storage failure without claiming success', async () => {
    mocks.upsert.mockResolvedValue({ error: { message: 'synthetic' } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(
      (
        await put({
          attested: true,
          termsVersion: '2026-11-29',
          confirmedByCaller: true,
        })
      ).status
    ).toBe(500);
    error.mockRestore();
  });
});
