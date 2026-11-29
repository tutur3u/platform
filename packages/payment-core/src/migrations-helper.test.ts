import type { SupabaseClient } from '@tuturuuu/supabase';
import { afterEach, expect, it, vi } from 'vitest';
import { upsertSubscriptionError } from './migrations-helper';

vi.mock('@tuturuuu/supabase/next/auth-session-user', () => ({
  resolveAuthenticatedSessionUser: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

it('keeps subscription error diagnostics on one line', async () => {
  const wsId = 'workspace\r\nname';
  const message = 'Database\rreturned\nan error';
  const rpc = vi.fn().mockResolvedValue({ error: { message } });
  const sbAdmin = { rpc } as unknown as SupabaseClient;
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});

  await expect(
    upsertSubscriptionError(sbAdmin, wsId, 'subscription failed', 'fixture')
  ).resolves.toEqual({ error: message });
  expect(rpc).toHaveBeenCalledWith('upsert_workspace_subscription_error', {
    _ws_id: wsId,
    _error_message: 'subscription failed',
    _error_source: 'fixture',
  });
  expect(log).toHaveBeenCalledExactlyOnceWith(
    'Failed to log subscription error for workspace workspacename:',
    'Databasereturnedan error'
  );
});
