import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));
vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  isTurnstileError: () => false,
  verifyTurnstileToken: vi.fn(),
}));
vi.mock('@/features/forms/response-copy-email', () => ({}));
vi.mock('@/features/forms/server', () => ({}));

import { POST } from './route';

it('answers a failure with a fixed message', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.admin.mockRejectedValue(new Error('relation "form_share_links"'));

  const response = await POST(
    new NextRequest('https://forms.test/api', { body: '{}', method: 'POST' }),
    { params: Promise.resolve({ shareCode: 'share' }) }
  );

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: 'Internal server error' });
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});
