import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { PUT } from './route';

const { rpc, can, membership } = vi.hoisted(() => ({
  membership: vi.fn(),
  rpc: vi.fn(),
  can: vi.fn(),
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => unknown) => (request: NextRequest) =>
      handler(
        request,
        { user: { id: 'actor' }, supabase: { rpc } },
        { wsId: ws }
      ),
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  isWorkspaceUuidLiteral: () => true,
  getPermissions: async () => ({
    membershipType: membership(),
    containsPermission: can,
  }),
}));
const ws = '123e4567-e89b-12d3-a456-426614174000';
const send = (body: unknown) =>
  PUT(
    new NextRequest('https://example.org/policy', {
      method: 'PUT',
      body: JSON.stringify(body),
    })
  );
beforeEach(() => {
  membership.mockReset().mockReturnValue('MEMBER');
  can.mockReset().mockReturnValue(true);
  rpc.mockReset().mockResolvedValue({ data: true });
});
it('rejects extra fields and denies missing publish permission before RPC', async () => {
  expect(
    (await send({ expectedProject: 'test', enabled: true, actor: ws })).status
  ).toBe(400);
  can.mockReturnValue(false);
  expect((await send({ expectedProject: 'test', enabled: false })).status).toBe(
    403
  );
  expect(can).toHaveBeenCalledWith('publish_external_projects');
  expect(rpc).not.toHaveBeenCalled();
});
it('binds project and workspace for both transitions, handles membership denial and conflicts', async () => {
  for (const enabled of [true, false]) {
    const body = { expectedProject: 'test', enabled };
    expect((await send(body)).status).toBe(204);
    expect(rpc).toHaveBeenCalledWith('set_workspace_public_credits', {
      p_ws: ws,
      p_project: 'test',
      p_enabled: enabled,
    });
    rpc.mockResolvedValueOnce({ data: false });
    expect((await send(body)).status).toBe(409);
    rpc.mockResolvedValueOnce({ error: { code: '42501' } });
    expect((await send(body)).status).toBe(403);
    rpc.mockResolvedValueOnce({ error: { code: 'XX000' } });
    expect((await send(body)).status).toBe(503);
  }
});

it('requires target membership even with publish permission', async () => {
  for (const type of ['GUEST', undefined]) {
    membership.mockReturnValue(type);
    expect(
      (await send({ expectedProject: 'test', enabled: true })).status
    ).toBe(403);
  }
  expect(rpc).not.toHaveBeenCalled();
});
