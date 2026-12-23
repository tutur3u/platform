import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

import { lookupAiDataConsent } from '../ai-data-consent-store';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['42501', '42501'],
  ['PRIVATE user@example.com', 'other'],
])('logs only a known error code for %s', async (code, expected) => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const admin = {
    schema: () => ({ rpc: async () => ({ data: null, error: { code } }) }),
  };

  await expect(lookupAiDataConsent('user-1', admin)).resolves.toBe(false);
  expect(logged).toHaveBeenCalledWith('AI data consent lookup failed', {
    code: expected,
  });
});
