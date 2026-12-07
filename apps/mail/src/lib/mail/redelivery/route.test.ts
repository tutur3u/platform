import { createAppSessionToken } from '@tuturuuu/auth/app-session';
import {
  CLI_APP_ACCESS_SCOPE,
  createCliAppSession,
} from '@tuturuuu/auth/cli-session';
import { hasAuthenticatedBearerToken } from '@tuturuuu/utils/api-proxy-guard';
import { NextRequest } from 'next/dist/server/web/spec-extension/request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../../../app/api/v1/mail/admin/redeliver/route';

const mocks = vi.hoisted(() => ({ mfa: vi.fn(), redeliver: vi.fn() }));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  isRequiredMfaAppSessionAllowed: mocks.mfa,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({}),
}));
vi.mock('./redeliver', () => ({ redeliverFromCatchAll: mocks.redeliver }));

const userId = '11111111-1111-4111-8111-111111111111';
const cli = (verifiedAt?: number) =>
  createCliAppSession({
    cliSessionId: '55555555-5555-4555-8555-555555555555',
    userId,
    ...(verifiedAt === undefined
      ? {}
      : { mfa: { sessionId: 'mfa-session', verifiedAt } }),
  }).access.token;

function post(
  headers: Record<string, string>,
  body: unknown = { address: 'an@tuturuuu.com' }
) {
  return POST(
    new NextRequest('https://mail.tuturuuu.com/api/v1/mail/admin/redeliver', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  );
}

describe('redeliver route authorization', () => {
  beforeEach(() => {
    mocks.mfa.mockReset().mockResolvedValue(true);
    mocks.redeliver.mockReset().mockResolvedValue({ error: 'forbidden' });
  });

  it.each([
    ['no credential', () => ({})],
    [
      'a CLI token sent as a cookie',
      () => ({ cookie: `tuturuuu_app_session=${cli()}` }),
    ],
    [
      'a session with the CLI scope that did not come from the CLI',
      () => ({
        authorization: `Bearer ${
          createAppSessionToken({
            originApp: 'web',
            scopes: [CLI_APP_ACCESS_SCOPE],
            targetApp: 'platform',
            userId,
          }).token
        }`,
      }),
    ],
    ['an invalid bearer', () => ({ authorization: 'Bearer ttr_app_x.y.z' })],
  ])('refuses %s', async (_label, headers) => {
    const response = await post(headers());

    expect(response.status).toBe(401);
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it('requires the account MFA policy to be met', async () => {
    mocks.mfa.mockResolvedValue(false);

    const response = await post({ authorization: `Bearer ${cli()}` });

    expect(response.status).toBe(403);
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it('refuses apply without the dry-run count', async () => {
    const response = await post(
      { authorization: `Bearer ${cli()}` },
      { address: 'an@tuturuuu.com', apply: true }
    );

    expect(response.status).toBe(400);
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it('takes the actor from the verified session and answers a refusal as 403', async () => {
    const response = await post(
      { authorization: `Bearer ${cli()}` },
      { address: 'AN@tuturuuu.com' }
    );

    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.redeliver.mock.calls[0]?.[0]).toEqual({
      actorId: userId,
      address: 'an@tuturuuu.com',
      apply: false,
      limit: 50,
    });
  });

  it('passes the Mail proxy as a bearer API request', () => {
    // Otherwise the proxy would demand a browser Mail session first.
    expect(
      hasAuthenticatedBearerToken(
        new Headers({ authorization: `Bearer ${cli()}` })
      )
    ).toBe(true);
  });
});

describe('redeliver route fresh MFA', () => {
  const now = new Date('2026-12-07T03:00:00.000Z');
  const secondsAgo = (age: number) => now.getTime() / 1000 - age;
  const apply = { address: 'an@tuturuuu.com', apply: true, expected: 1 };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    mocks.mfa.mockReset().mockResolvedValue(true);
    mocks.redeliver.mockReset().mockResolvedValue({ operationId: userId });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['no MFA proof', undefined],
    ['a proof older than 600 seconds', 601],
    ['a proof dated in the future', -1],
  ])('refuses apply with %s before anything runs', async (_label, age) => {
    const token = cli(age === undefined ? undefined : secondsAgo(age));

    const response = await post({ authorization: `Bearer ${token}` }, apply);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'mfa_step_up_required' });
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it('allows a dry run with the same stale proof', async () => {
    const response = await post({
      authorization: `Bearer ${cli(secondsAgo(601))}`,
    });

    expect(response.status).toBe(200);
    expect(mocks.redeliver.mock.calls[0]?.[0]).toMatchObject({ apply: false });
  });

  it('applies with a proof from the last 600 seconds', async () => {
    const response = await post(
      { authorization: `Bearer ${cli(secondsAgo(600))}` },
      apply
    );

    expect(response.status).toBe(200);
    expect(mocks.redeliver.mock.calls[0]?.[0]).toMatchObject({ apply: true });
  });
});
