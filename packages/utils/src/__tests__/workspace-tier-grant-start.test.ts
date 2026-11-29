import { createClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types/supabase';
import { afterEach, expect, it, vi } from 'vitest';
import { getWorkspaceTierMap } from '../workspace-tier';
import { tierFixtureTime } from './workspace-tier-fixture';

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  [1, 'FREE'],
  [0, 'PRO'],
])(
  'resolves a review grant starting %+d ms from the lookup time to %s',
  async (offset, tier) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(tierFixtureTime);

    const workspaceId = '5c460000-0000-4000-8000-00000000000a';
    const createdAt = new Date(
      tierFixtureTime.getTime() + offset
    ).toISOString();
    const client = createClient<Database>('https://fixture.test', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          const url = new URL(input.toString());
          if (url.pathname.endsWith('/workspace_subscriptions'))
            return Response.json([]);
          if (url.pathname.endsWith('/workspace_review_plan_grants')) {
            expect(url.searchParams.get('ws_id')).toBe(`in.(${workspaceId})`);
            const latestStart = url.searchParams.get('created_at');
            return Response.json(
              latestStart?.startsWith('lte.') &&
                createdAt > latestStart.slice(4)
                ? []
                : [{ ws_id: workspaceId, tier: 'PRO' }]
            );
          }
          throw new Error(`Unexpected tier request: ${url.pathname}`);
        },
      },
    });

    const tiers = await getWorkspaceTierMap(
      client as unknown as Parameters<typeof getWorkspaceTierMap>[0],
      [` ${workspaceId.toUpperCase()} `, workspaceId]
    );
    expect(tiers.get(workspaceId)).toBe(tier);
  }
);
