import { createClient } from '@supabase/supabase-js';
import type { Database } from '@tuturuuu/types/supabase';
import { afterEach, expect, it, vi } from 'vitest';
import { getWorkspaceTierMap } from '../workspace-tier';
import { tierFixtureTime } from './workspace-tier-fixture';

afterEach(() => {
  vi.useRealTimers();
});

it.fails('excludes a review grant whose creation instant is still in the future', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(tierFixtureTime);

  const workspaceId = '5c460000-0000-4000-8000-000000000009';
  const createdAt = new Date(tierFixtureTime.getTime() + 1).toISOString();
  const client = createClient<Database>('https://fixture.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(input.toString());
        if (url.pathname.endsWith('/workspace_subscriptions'))
          return Response.json([]);
        if (url.pathname.endsWith('/workspace_review_plan_grants')) {
          const latestStart = url.searchParams.get('created_at');
          return Response.json(
            latestStart?.startsWith('lte.') && createdAt > latestStart.slice(4)
              ? []
              : [{ ws_id: workspaceId, tier: 'PRO' }]
          );
        }
        throw new Error(`Unexpected tier request: ${url.pathname}`);
      },
    },
  });

  const tiers = await getWorkspaceTierMap(client, [workspaceId]);
  expect(tiers.get(workspaceId)).toBe('FREE');
});
