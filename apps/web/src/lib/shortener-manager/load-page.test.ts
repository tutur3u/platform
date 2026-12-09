import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadShortenerManagerPage } from './load-page';

const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  admin: vi.fn(),
  schema: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.sessionUser,
}));

const actorId = '12345678-1234-4234-8234-123456789abc';
const link = {
  id: '12345678-1234-4234-8234-123456789abd',
  slug: 'demo',
  link: 'https://example.com',
  domain: 'example.com',
  title: null,
  protected: false,
  created_at: '2026-12-01T00:00:00Z',
  expires_at: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue({ schema: mocks.schema });
  mocks.schema.mockReturnValue({ rpc: mocks.rpc });
});

describe('Shortener manager page loader', () => {
  it('refuses a signed-out visitor without calling the manager', async () => {
    mocks.sessionUser.mockResolvedValue({ user: null });
    await expect(loadShortenerManagerPage()).resolves.toEqual({
      kind: 'refused',
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses a signed-in non-staff actor on the database manager decision', async () => {
    mocks.sessionUser.mockResolvedValue({ user: { id: actorId } });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    await expect(loadShortenerManagerPage()).resolves.toEqual({
      kind: 'refused',
    });
    expect(mocks.admin).toHaveBeenCalledWith({
      noCookie: true,
      auditActorId: actorId,
    });
    expect(mocks.schema).toHaveBeenCalledWith('private');
    expect(mocks.rpc).toHaveBeenCalledWith('manage_platform_shortener_links', {
      p_actor_id: actorId,
      p_action: 'list',
      p_input: {},
    });
  });

  it('returns the first page for an actor the manager admits', async () => {
    mocks.sessionUser.mockResolvedValue({ user: { id: actorId } });
    mocks.rpc.mockResolvedValue({
      data: { links: [link], nextCursor: null },
      error: null,
    });
    await expect(loadShortenerManagerPage()).resolves.toEqual({
      kind: 'ready',
      page: { links: [link], nextCursor: null },
    });
  });

  it('fails loudly instead of rendering on other database errors', async () => {
    mocks.sessionUser.mockResolvedValue({ user: { id: actorId } });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'XX000' } });
    await expect(loadShortenerManagerPage()).rejects.toThrow();
  });
});
