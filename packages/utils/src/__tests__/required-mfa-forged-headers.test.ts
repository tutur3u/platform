// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { enforceRequiredMfaRequest } from '../required-mfa-runtime';

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.admin,
}));

const forged = {
  'x-tuturuuu-auth-assurance': 'allowed',
  'x-tuturuuu-verified-user': 'forged-user',
  'x-tuturuuu-user-id': 'forged-user',
  'x-tuturuuu-aal': 'aal2',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockRejectedValue(new Error('SUPABASE_SECRET_KEY is missing'));
});

it('still fails closed with 503 when a credentialed request carries forged assurance headers', async () => {
  const response = await enforceRequiredMfaRequest(
    new NextRequest('https://tools.test/api/v1/example', {
      headers: {
        authorization: 'Bearer eyJsynthetic.session.token',
        ...forged,
      },
    })
  );
  expect(response?.status).toBe(503);
  await expect(response?.json()).resolves.toMatchObject({
    code: 'AUTH_UNAVAILABLE',
  });
});

it('reads no identity from forged headers when no credential is present', async () => {
  const response = await enforceRequiredMfaRequest(
    new NextRequest('https://tools.test/api/v1/example', { headers: forged })
  );
  expect(response).toBeNull();
  expect(mocks.admin).not.toHaveBeenCalled();
});
