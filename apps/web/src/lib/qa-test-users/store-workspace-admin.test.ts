import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { describe, expect, it, vi } from 'vitest';
import { createQaStore, QaStoreError } from './store';

const operatorUserId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const workspaceId = '33333333-3333-4333-8333-333333333333';
const grantId = '44444444-4444-4444-8444-444444444444';
const roleId = '55555555-5555-4555-8555-555555555555';
const runId = 'abcd1234';
const input = {
  runId,
  expiredOnly: false,
  actor: 'operator',
  actorUserId: operatorUserId,
  limit: 20,
} as const;

function fixture(result: { data: unknown; error: { code: string } | null }) {
  const rpc = vi.fn(async () => result);
  const schema = vi.fn(() => ({ rpc }));
  const store = createQaStore({ schema } as unknown as TypedSupabaseClient);
  return { store, schema, rpc };
}

describe('QA workspace admin store', () => {
  it('passes scoped cleanup parameters to the private RPC and validates the result', async () => {
    const result = { fenced: false, revokedCount: 1, grantIds: [grantId] };
    const { store, schema, rpc } = fixture({ data: result, error: null });
    await expect(store.cleanupWorkspaceAdminGrants(input)).resolves.toEqual(
      result
    );
    expect(schema).toHaveBeenCalledWith('private');
    expect(rpc).toHaveBeenCalledWith('qa_test_cleanup_workspace_admin_grants', {
      p_run_id: runId,
      p_expired_only: false,
      p_actor: 'operator',
      p_actor_user: operatorUserId,
      p_limit: 20,
    });
  });

  it('preserves the precise missing-RPC error code for the cleanup route', async () => {
    const { store } = fixture({ data: null, error: { code: 'PGRST202' } });
    await expect(
      store.cleanupWorkspaceAdminGrants(input)
    ).rejects.toMatchObject({
      name: 'QaStoreError',
      code: 'PGRST202',
      status: 503,
    });
  });

  it('fails closed on a malformed RPC result', async () => {
    const { store } = fixture({ data: { revokedCount: '1' }, error: null });
    await expect(
      store.cleanupWorkspaceAdminGrants(input)
    ).rejects.toBeInstanceOf(QaStoreError);
  });

  it('binds the grant to the operator and workspace and returns the validated grant', async () => {
    const result = {
      grantId,
      roleId,
      runId,
      userId,
      workspaceId,
      role: 'admin',
      email: 'qa+abcd1234-2@tuturuuu.com',
      grantedAt: '2026-12-02T00:00:00Z',
      expiresAt: '2026-12-02T01:00:00Z',
    };
    const { store, rpc } = fixture({ data: result, error: null });
    await expect(
      store.grantWorkspaceAdmin({
        userId,
        workspaceId,
        operatorUserId,
        ttlSeconds: 3600,
      })
    ).resolves.toEqual(result);
    expect(rpc).toHaveBeenCalledWith('qa_test_grant_workspace_admin', {
      p_user_id: userId,
      p_ws_id: workspaceId,
      p_operator: operatorUserId,
      p_ttl_seconds: 3600,
    });
  });
});
