import { beforeEach, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  permissions: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  adminRpc: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: mocks.session,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: () => ({ rpc: mocks.adminRpc }),
  createClient: () => ({ auth: { getUser: mocks.getUser }, rpc: mocks.rpc }),
}));

const origin = 'https://admin.example.test';
const zero = '00000000-0000-0000-0000-000000000000';
const target = '11111111-1111-1111-1111-111111111111';
const version = '22222222-2222-2222-2222-222222222222';
const actor = '33333333-3333-3333-3333-333333333333';
const change = {
  action: 'bind',
  partner: 'easy-test',
  ws_id: target,
  version: zero,
};

function post(body: unknown = change, headers: Record<string, string> = {}) {
  return POST(
    new Request(`${origin}/api/v1/infrastructure/easy`, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { origin, 'content-type': 'application/json', ...headers },
    })
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ id: actor });
  mocks.permissions.mockResolvedValue({
    membershipType: 'MEMBER',
    containsPermission: () => true,
  });
  mocks.getUser.mockResolvedValue({ data: { user: { id: actor } } });
});

it('rejects cross-origin and explicit client credentials', async () => {
  const foreign = await post(change, { origin: 'https://other.test' });
  const client = await post(change, { authorization: 'Basic invalid' });
  expect(foreign.status).toBe(403);
  expect(client.status).toBe(403);
  expect(mocks.session).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  ['GUEST', ['manage_workspace_roles', 'view_infrastructure']],
  ['MEMBER', ['manage_workspace_roles']],
  ['MEMBER', ['view_infrastructure']],
] as const)('requires root MEMBER and both permissions', async (type, ids) => {
  mocks.permissions.mockResolvedValue({
    membershipType: type,
    containsPermission: (id: string) => ids.some((value) => value === id),
  });
  const denied = await post();
  expect(denied.status).toBe(403);
  expect(denied.headers.get('cache-control')).toBe('private, no-store');
  expect(await denied.json()).toEqual({ saved: false });
  expect(mocks.adminRpc).not.toHaveBeenCalled();
  expect(mocks.getUser).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('requires a matching verified central user on each request', async () => {
  mocks.session.mockResolvedValueOnce(null);
  const denied = await post();
  expect(denied.status).toBe(401);
  expect(denied.headers.get('cache-control')).toBe('private, no-store');
  expect(await denied.json()).toEqual({ saved: false });
  expect(mocks.getUser).not.toHaveBeenCalled();
  expect(mocks.rpc).not.toHaveBeenCalled();
  const anonymous = { id: actor, is_anonymous: true };
  for (const user of [null, { id: 'other' }, anonymous]) {
    mocks.getUser.mockResolvedValueOnce({ data: { user } });
    expect((await post()).status).toBe(401);
  }
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.adminRpc).not.toHaveBeenCalled();
});

it('never forwards production enable or an unrecognized change', async () => {
  const production = { ...change, partner: 'easy', action: 'enable' };
  expect((await post(production)).status).toBe(403);
  for (const invalid of [
    { partner: 'other' },
    { action: 'push' },
    { version: 'old' },
    { actor: 'other' },
    { enabled: true },
    { ws_id: null },
  ]) {
    expect((await post({ ...change, ...invalid })).status).toBe(400);
  }
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  ['easy', 'bind'],
  ['easy-test', 'bind'],
  ['easy-test', 'enable'],
  ['easy-test', 'disable'],
  ['easy', 'disable'],
])('passes %s %s to the session RPC only', async (partner, action) => {
  const row = {
    partner,
    ws_id: target,
    allowed_ws_id: action === 'disable' ? null : target,
    allowed_ws_name: action === 'disable' ? null : 'Sample',
    enabled: action === 'enable',
    push_enabled: false,
    has_dependents: false,
    version,
  };
  const other = {
    ...row,
    partner: partner === 'easy' ? 'easy-test' : 'easy',
    ws_id: null,
    enabled: false,
    version: zero,
  };
  const event = {
    actor,
    action,
    partner,
    occurred_at: '2026-01-01T00:00:00+00:00',
    old_ws_id: action === 'bind' ? null : target,
    ws_id: target,
    enabled: row.enabled,
    version,
  };
  const data = { links: [row, other], audit: [event] };
  mocks.rpc.mockResolvedValue({ data });
  const response = await post({ ...change, partner, action });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ saved: true });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    'admin_set_parent_portal_link',
    { p_partner: partner, p_action: action, p_ws_id: target, p_version: zero }
  );
  expect(mocks.adminRpc).not.toHaveBeenCalled();
  mocks.rpc.mockResolvedValue({ data: { ...data, audit: [] } });
  expect((await post({ ...change, partner, action })).status).toBe(502);
});

it.each([
  ['PT409', 409],
  ['42501', 403],
  ['22023', 400],
  ['55P03', 503],
  ['unknown', 502],
] as const)('maps %s without leaking or retrying', async (code, status) => {
  mocks.rpc.mockResolvedValue({ error: { code, message: 'private error' } });
  const response = await post();
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ saved: false });
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it('never confirms an incomplete database response', async () => {
  mocks.rpc.mockResolvedValue({ data: { links: [], audit: [] } });
  expect((await post()).status).toBe(502);
});
