// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { verifyAppSessionToken } from '@tuturuuu/auth/app-session';
import { DEFAULT_APP_COORDINATION_SESSION_POLICY } from '@tuturuuu/auth/app-session-policy';
import { createAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_USER_APP_SESSION_AUTH,
  CURRENT_USER_PROFILE_READ_APP_SESSION_AUTH,
  CURRENT_USER_PROFILE_WRITE_APP_SESSION_AUTH,
} from '@/legacy-api-routes/v1/users/me/session-auth';
import { verifyConfiguredAppSessionRequest } from '@/lib/api-auth-app-session';
import { createExchangeTokenBody } from '@/lib/auth/external-app-exchange-response';
import { appTokenHasRequiredScope } from '@/lib/external-projects/access-mode';
import { UPSKII_MEET_MUTATION_SCOPES } from '@/lib/integrations/upskii/constants';
import {
  LINK_ONLY_SCOPES,
  withUpskiiLiveClassConsent,
} from './link-only-scopes';

const adminClient = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: adminClient,
}));

const webSrc = join(__dirname, '../..');

const LINK_WRITE_SCOPE = 'upskii-link:write';
const MEET_SCOPES = [
  'upskii:meet:join',
  'upskii:meet:start',
  'upskii:meet:submit',
  'upskii:meet:approve',
] as const;
const LIVE_CLASS_CONSENT_SCOPE = 'meet:rooms:external-class:write';
const scopes = [LINK_WRITE_SCOPE, ...MEET_SCOPES, LIVE_CLASS_CONSENT_SCOPE];

const ALLOWED_SOURCES = new Set([
  'app/api/v1/integrations/upskii/link/route.ts',
  'lib/app-coordination/link-only-scopes.ts',
  'lib/integrations/upskii/constants.ts',
]);
const MEET_SCOPE_SOURCES = new Set([
  ...ALLOWED_SOURCES,
  'lib/integrations/upskii/native-meet.ts',
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx)$/u.test(name) && !/\.test\.tsx?$/u.test(name)
      ? [path]
      : [];
  });
}

describe.each(scopes)('link-only bearer %s', (scope) => {
  beforeEach(() => {
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'test-secret');
    adminClient.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const bearer = () =>
    createAppCoordinationToken({
      expiresInSeconds: 120,
      scopes: [scope],
      targetApp: 'upskii',
      userId: 'user-1',
    });

  it('is refused by every current-user app-session option', () => {
    const { token } = bearer();
    for (const options of [
      CURRENT_USER_APP_SESSION_AUTH,
      ...CURRENT_USER_PROFILE_READ_APP_SESSION_AUTH,
      ...CURRENT_USER_PROFILE_WRITE_APP_SESSION_AUTH,
    ]) {
      expect(verifyAppSessionToken(token, options).ok).toBe(false);
    }
  });

  it.each([
    ['current-user profile reads', CURRENT_USER_PROFILE_READ_APP_SESSION_AUTH],
    [
      'current-user profile writes',
      CURRENT_USER_PROFILE_WRITE_APP_SESSION_AUTH,
    ],
    ['first-party satellite sessions', CURRENT_USER_APP_SESSION_AUTH],
  ] as const)('gets 401 from the %s route gate', async (_label, options) => {
    const { token } = bearer();
    const result = await verifyConfiguredAppSessionRequest(
      {
        headers: new Headers({ authorization: `Bearer ${token}` }),
        url: 'https://tuturuuu.com/api/v1/users/me/profile',
      } as never,
      options
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
    expect(adminClient).not.toHaveBeenCalled();
  });

  it('is refused by every external-project scope mode', () => {
    const { claims } = bearer();
    for (const mode of ['read', 'edit', 'manage', 'publish'] as const) {
      expect(appTokenHasRequiredScope(claims, mode)).toBe(false);
    }
  });

  it('issues a scoped bearer with a 120-second ceiling and no refresh', () => {
    const body = createExchangeTokenBody({
      email: null,
      mfa: null,
      policy: DEFAULT_APP_COORDINATION_SESSION_POLICY,
      scopes: [scope, 'users:profile:read', 'external-projects:read'],
      targetApp: 'upskii',
      userId: 'user-1',
      userProfile: {
        id: 'user-1',
        email: null,
        name: null,
        avatarUrl: null,
        avatar_url: null,
        displayName: null,
        display_name: null,
        fullName: null,
        full_name: null,
      },
    });
    expect(body.scopes).toEqual([scope]);
    expect(body.expiresIn).toBe(120);
    expect(body.refreshEarlySeconds).toBe(0);
    expect(body).not.toHaveProperty('refreshToken');
    expect(body).not.toHaveProperty('refreshExpiresAt');
    expect(body).not.toHaveProperty('refreshExpiresIn');
  });
});

describe('link-only scope inventory', () => {
  it('keeps a live-class consent only on an Upskii link bearer the user approved', () => {
    const linkScopes = [LINK_WRITE_SCOPE];
    expect(
      withUpskiiLiveClassConsent(
        linkScopes,
        [LIVE_CLASS_CONSENT_SCOPE],
        'upskii'
      )
    ).toEqual([LINK_WRITE_SCOPE, LIVE_CLASS_CONSENT_SCOPE]);
    expect(withUpskiiLiveClassConsent(linkScopes, [], 'upskii')).toEqual(
      linkScopes
    );
    expect(
      withUpskiiLiveClassConsent(
        linkScopes,
        [LIVE_CLASS_CONSENT_SCOPE],
        'other'
      )
    ).toEqual(linkScopes);
    expect(
      withUpskiiLiveClassConsent(
        ['profile'],
        [LIVE_CLASS_CONSENT_SCOPE],
        'upskii'
      )
    ).toEqual(['profile']);
  });

  it('covers every declared Meet grant', () => {
    expect(Object.values(UPSKII_MEET_MUTATION_SCOPES)).toEqual(MEET_SCOPES);
    expect(LINK_ONLY_SCOPES).toEqual(scopes);
  });

  it.each([
    {
      name: 'link-write',
      pattern: /upskii-link:write|UPSKII_LINK_WRITE_SCOPE|LINK_ONLY_SCOPES/u,
      allowed: ALLOWED_SOURCES,
    },
    {
      name: 'live-class consent',
      pattern:
        /meet:rooms:external-class:write|UPSKII_LIVE_CLASS_CONSENT_SCOPE/u,
      allowed: new Set([
        ...ALLOWED_SOURCES,
        'lib/auth/external-session-transfer.ts',
      ]),
    },
    {
      name: 'Meet mutation',
      // The guest rate-limit key uses the same prefix as the mutation scopes.
      pattern:
        /upskii:meet:(?!guest:\$\{ip\})|UPSKII_MEET_MUTATION_SCOPES|UPSKII_LINK_SCOPES|isUpskiiMeetMutationScope/u,
      allowed: MEET_SCOPE_SOURCES,
    },
  ])(
    'restricts $name scope references to their owners',
    ({ pattern, allowed }) => {
      const offenders = sourceFiles(webSrc)
        .filter((file) => pattern.test(readFileSync(file, 'utf8')))
        .map((file) => relative(webSrc, file).split('\\').join('/'))
        .filter((file) => !allowed.has(file));
      expect(offenders).toEqual([]);
    }
  );
});
