import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import { describe, expect, it, vi } from 'vitest';
import { getUserWorkspaceSubscriptionInfo } from './account-deletion-billing';

const row = (ws: string, more: Record<string, unknown> = {}) => ({
  member_count: 1,
  polar_subscription_id: null,
  pricing_model: null,
  subscription_tier: null,
  ws_id: ws,
  ws_name: ws,
  ws_personal: false,
  ...more,
});

function admin(
  rows: ReturnType<typeof row>[],
  open: Record<string, boolean | null> = {},
  error: { code: string } | null = null
) {
  const guard = vi.fn(async (_name: string, args: { p_ws_id: string }) => ({
    data: error ? null : args.p_ws_id in open ? open[args.p_ws_id] : false,
    error,
  }));
  const client = {
    rpc: vi.fn(async () => ({ data: rows, error: null })),
    schema: vi.fn(() => ({ rpc: guard })),
  };
  return { client: client as unknown as TypedSupabaseClient, guard };
}
const ids = (list: { wsId: string }[]) => list.map(({ wsId }) => wsId);

describe('getUserWorkspaceSubscriptionInfo', () => {
  it('blocks a workspace whose billing is open without a running plan', async () => {
    const { client } = admin([row('unpaid'), row('free')], { unpaid: true });
    const result = await getUserWorkspaceSubscriptionInfo(client, 'user');
    expect(result.blocking).toEqual([
      expect.objectContaining({ needsSupport: true, wsId: 'unpaid' }),
    ]);
    expect(ids(result.singleMemberFree)).toContain('free');
  });

  it('asks once for each workspace the person would leave empty', async () => {
    const { client, guard } = admin([
      row('paid', { subscription_tier: 'PRO' }),
      row('paid', { subscription_tier: 'FREE' }),
      row('personal', { ws_personal: true }),
      row('shared', { member_count: 2 }),
      row('free', { subscription_tier: 'FREE' }),
      row('free', { subscription_tier: 'FREE' }),
    ]);
    const result = await getUserWorkspaceSubscriptionInfo(client, 'user');
    expect(guard.mock.calls).toEqual([
      ['workspace_has_blocking_subscription', { p_ws_id: 'free' }],
    ]);
    expect(result.blocking).toEqual([
      expect.objectContaining({ needsSupport: false, wsId: 'paid' }),
    ]);
  });

  it('stops when the billing cannot be read', async () => {
    const failed = admin([row('free')], {}, { code: '57014' });
    await expect(
      getUserWorkspaceSubscriptionInfo(failed.client, 'user')
    ).rejects.toEqual({ code: '57014' });
    const unknown = admin([row('free')], { free: null });
    await expect(
      getUserWorkspaceSubscriptionInfo(unknown.client, 'user')
    ).rejects.toThrow('The billing is unknown');
  });
});
