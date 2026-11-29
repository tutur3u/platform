import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, connection: vi.fn() };
});
vi.mock('@/lib/workspace-route-access', () => ({
  resolveWorkspaceRouteAccess: mocks.access,
}));
vi.mock('@tuturuuu/meet-core/features/workspace-settings/server', () => ({
  readWorkspaceMeetSettings: mocks.read,
  writeWorkspaceMeetSettings: mocks.write,
}));

import { GET, PUT } from './route';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const USER = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const params = { params: Promise.resolve({ wsId: 'personal' }) };
const stored = {
  roomDefaults: { skipLobby: true },
  roomMiraEnabled: true,
  revision: 2,
  updatedAt: '2026-11-29T03:00:00.000Z',
};
const put = (body: unknown) =>
  PUT(
    new Request('http://localhost/api', {
      method: 'PUT',
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    params
  );

describe('workspace Meet defaults route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.access.mockResolvedValue({
      ok: true,
      user: { id: USER },
      permissions: { wsId: WS },
    });
    mocks.read.mockResolvedValue(stored);
    mocks.write.mockResolvedValue({ ...stored, revision: 3 });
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
      (await put({ roomDefaults: {}, roomMiraEnabled: true })).status
    ).toBe(403);
    expect(mocks.access).toHaveBeenCalledWith(expect.any(Request), 'personal', [
      'manage_workspace_settings',
    ]);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('reads the resolved workspace for an alias', async () => {
    const response = await GET(new Request('http://localhost/api'), params);
    expect(await response.json()).toEqual(stored);
    expect(mocks.read).toHaveBeenCalledWith(WS);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('saves validated presets with the caller as editor', async () => {
    const body = {
      roomDefaults: { skipLobby: true, micsLocked: true, maxParticipants: 25 },
      roomMiraEnabled: false,
    };
    const response = await put(body);
    expect(response.status).toBe(200);
    expect(mocks.write).toHaveBeenCalledWith(WS, body, USER);
    expect((await response.json()).revision).toBe(3);
  });

  it.each([
    '{',
    { roomDefaults: { admissionClosed: true }, roomMiraEnabled: true },
    { roomDefaults: { maxParticipants: 101 }, roomMiraEnabled: true },
    { roomDefaults: {}, roomMiraEnabled: 'yes' },
  ])('rejects invalid presets %j', async (body) => {
    expect((await put(body)).status).toBe(400);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('bounds the request size', async () => {
    expect((await put('x'.repeat(5000))).status).toBe(413);
  });

  it('reports storage failures without leaking details', async () => {
    mocks.write.mockRejectedValue(new Error('secret detail'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await put({ roomDefaults: {}, roomMiraEnabled: true });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret');
    error.mockRestore();
  });
});
