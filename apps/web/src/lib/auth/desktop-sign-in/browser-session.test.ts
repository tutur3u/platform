import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { readBrowserSignIn } from './browser-session';

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  getClaims: vi.fn(),
  active: vi.fn(),
  assurance: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => ({ auth }),
  createAdminClient: vi.fn(),
}));
vi.mock('../sign-in-handoff', () => ({
  isBrowserSessionId: (value: unknown) => typeof value === 'string',
  isSignInSessionActive: auth.active,
}));
vi.mock('@tuturuuu/utils/required-mfa-request', () => ({
  checkRequiredAccountMfa: auth.assurance,
}));

const user = {
  id: randomUUID(),
  email: 'member@tuturuuu.com',
  email_confirmed_at: '2026-01-01',
  identities: [{ provider: 'google' }],
  app_metadata: {},
};
const request = { headers: new Headers() };

function claims(method: string, age = 0) {
  return {
    sub: user.id,
    session_id: randomUUID(),
    aal: 'aal1',
    amr: [{ method, timestamp: Math.floor(Date.now() / 1000) - age }],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.getUser.mockResolvedValue({ data: { user } });
  auth.getClaims.mockResolvedValue({ data: { claims: claims('oauth') } });
  auth.active.mockResolvedValue(true);
  auth.assurance.mockResolvedValue({ status: 'allowed', userId: user.id });
});

it.each(['password', 'oauth', 'passkey'])(
  'accepts a current %s sign-in',
  async (method) => {
    auth.getClaims.mockResolvedValue({ data: { claims: claims(method) } });
    expect((await readBrowserSignIn(request, 'dev')).status).toBe('ready');
  }
);

it('requires a new interactive sign-in for an old or recovery session', async () => {
  for (const [proof, status] of [
    [claims('oauth', 301), 'again'],
    [claims('recovery'), 'other-way'],
    [claims('otp'), 'other-way'],
    [claims('sso/saml'), 'other-way'],
  ] as const) {
    auth.getClaims.mockResolvedValue({ data: { claims: proof } });
    expect((await readBrowserSignIn(request, 'stable')).status).toBe(status);
  }
});

it('checks both enrolled factors and mandatory account policy', async () => {
  const enrolled = { ...user, factors: [{ status: 'verified' }] };
  auth.getUser.mockResolvedValueOnce({ data: { user: enrolled } });
  expect((await readBrowserSignIn(request, 'nightly')).status).toBe(
    'second-factor'
  );
  auth.assurance.mockResolvedValueOnce({ status: 'required' });
  expect((await readBrowserSignIn(request, 'nightly')).status).toBe(
    'second-factor'
  );
});

it('refuses a revoked session and a change to an outside account', async () => {
  auth.active.mockResolvedValueOnce(false);
  expect((await readBrowserSignIn(request, 'canary')).status).toBe('refused');
  const outside = { ...user, email: 'outside@example.org' };
  auth.getUser.mockResolvedValueOnce({ data: { user: outside } });
  expect((await readBrowserSignIn(request, 'canary')).status).toBe(
    'not-offered'
  );
});
