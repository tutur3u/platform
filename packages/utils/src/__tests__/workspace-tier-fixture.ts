import { createClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types/supabase';
import { vi } from 'vitest';

export const tierFixtureTime = new Date('2026-11-30T00:00:00.000Z');

export const tierCases = [
  ['active-grant', 'PRO'],
  ['higher-subscription', 'ULTRA'],
  ['expired-grant', 'PLUS'],
  ['revoked-grant', 'FREE'],
  ['no-plan', 'FREE'],
] as const;

export function createWorkspaceTierFixture() {
  const subscriptions = [
    { ws_id: 'active-grant', product_id: 'free' },
    { ws_id: 'higher-subscription', product_id: 'ultra' },
    { ws_id: 'expired-grant', product_id: null },
    { ws_id: 'expired-grant', product_id: 'plus' },
    { ws_id: 'expired-grant', product_id: 'ultra' },
  ];
  const future = '2026-12-01T00:00:00.000Z';
  const grants = [
    {
      ws_id: 'active-grant',
      tier: 'PLUS',
      expires_at: future,
      revoked_at: null,
    },
    {
      ws_id: 'active-grant',
      tier: 'PRO',
      expires_at: future,
      revoked_at: null,
    },
    {
      ws_id: 'higher-subscription',
      tier: 'PLUS',
      expires_at: future,
      revoked_at: null,
    },
    {
      ws_id: 'expired-grant',
      tier: 'PRO',
      expires_at: tierFixtureTime.toISOString(),
      revoked_at: null,
    },
    {
      ws_id: 'revoked-grant',
      tier: 'PRO',
      expires_at: future,
      revoked_at: tierFixtureTime.toISOString(),
    },
    { ws_id: 'guest-ws', tier: 'PRO', expires_at: future, revoked_at: null },
  ];
  const products = [
    { id: 'free', tier: 'FREE' },
    { id: 'plus', tier: 'PLUS' },
    { id: 'ultra', tier: 'ULTRA' },
  ];
  const requests: URL[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(input.toString());
    requests.push(url);
    const query = url.searchParams;
    const matchIn = (field: string, value: string) =>
      query.get(field)?.slice(4, -1).split(',').includes(value);
    switch (url.pathname.split('/').at(-1)) {
      case 'workspace_subscriptions':
        return Response.json(
          subscriptions.filter(
            (row) =>
              matchIn('ws_id', row.ws_id) &&
              query.get('status') === 'eq.active' &&
              (row.product_id || query.get('product_id') !== 'not.is.null')
          )
        );
      case 'workspace_review_plan_grants': {
        const expiresAfter = query.get('expires_at')?.slice(3);
        return Response.json(
          grants
            .filter(
              (row) =>
                matchIn('ws_id', row.ws_id) &&
                (!expiresAfter || row.expires_at > expiresAfter) &&
                (!query.has('revoked_at') || row.revoked_at === null)
            )
            .map(({ ws_id, tier }) => ({ ws_id, tier }))
        );
      }
      case 'workspace_subscription_products':
        return Response.json(products.filter((row) => matchIn('id', row.id)));
      default:
        throw new Error(`Unexpected tier request: ${url.pathname}`);
    }
  });
  const client = createClient<Database>('https://fixture.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch },
  });
  return { client, requests };
}
