import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorizeAiCreditGrantRequest, canGrantAiCredits } from './server';

const { authorizeInfrastructureAdminRequest, createAdminClient } = vi.hoisted(
  () => ({
    authorizeInfrastructureAdminRequest: vi.fn(),
    createAdminClient: vi.fn(),
  })
);

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({ createAdminClient }));
vi.mock('@/lib/infrastructure-admin-access', () => ({
  authorizeInfrastructureAdminRequest,
}));

const ROOT = '00000000-0000-0000-0000-000000000000';

function sbAdmin(row: unknown, error: unknown = null) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error }),
  };
  return { client: { from: vi.fn(() => query) }, query };
}

describe('authorizeAiCreditGrantRequest', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('passes through a refused infrastructure check', async () => {
    const refused = {
      ok: false,
      response: NextResponse.json({}, { status: 403 }),
    };
    authorizeInfrastructureAdminRequest.mockResolvedValue(refused);

    expect(await authorizeAiCreditGrantRequest()).toBe(refused);
    expect(authorizeInfrastructureAdminRequest).toHaveBeenCalledWith(
      'manage_workspace_roles',
      true,
      undefined
    );
  });

  it('requires a stored root MEMBER row, not a synthesized creator membership', async () => {
    const { client, query } = sbAdmin(null);
    authorizeInfrastructureAdminRequest.mockResolvedValue({
      ok: true,
      sbAdmin: client,
      user: { id: 'creator-1' },
    });

    const result = await authorizeAiCreditGrantRequest();

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
    expect(client.from).toHaveBeenCalledWith('workspace_members');
    expect(query.eq).toHaveBeenCalledWith('ws_id', ROOT);
    expect(query.eq).toHaveBeenCalledWith('user_id', 'creator-1');
    expect(query.eq).toHaveBeenCalledWith('type', 'MEMBER');
  });

  it('fails closed when the membership lookup errors', async () => {
    const { client } = sbAdmin(null, { code: 'XX000' });
    authorizeInfrastructureAdminRequest.mockResolvedValue({
      ok: true,
      sbAdmin: client,
      user: { id: 'admin-1' },
    });

    expect((await authorizeAiCreditGrantRequest()).ok).toBe(false);
  });

  it('admits an admin with a root MEMBER row', async () => {
    const { client } = sbAdmin({ user_id: 'admin-1' });
    const auth = { ok: true, sbAdmin: client, user: { id: 'admin-1' } };
    authorizeInfrastructureAdminRequest.mockResolvedValue(auth);

    expect(await authorizeAiCreditGrantRequest()).toBe(auth);
  });
});

describe('canGrantAiCredits', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  const permissions = (allowed: boolean) => ({
    containsPermission: vi.fn(() => allowed),
  });

  it('hides the link without the grant permission, before any lookup', async () => {
    expect(await canGrantAiCredits('admin-1', permissions(false))).toBe(false);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it('uses the same stored root MEMBER predicate as the page', async () => {
    const missing = sbAdmin(null);
    createAdminClient.mockResolvedValue(missing.client);
    expect(await canGrantAiCredits('creator-1', permissions(true))).toBe(false);
    expect(missing.query.eq).toHaveBeenCalledWith('type', 'MEMBER');

    const present = sbAdmin({ user_id: 'admin-1' });
    createAdminClient.mockResolvedValue(present.client);
    expect(await canGrantAiCredits('admin-1', permissions(true))).toBe(true);
  });
});
