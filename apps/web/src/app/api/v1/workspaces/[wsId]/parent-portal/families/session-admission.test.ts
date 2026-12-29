// @vitest-environment node
import {
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session';
import { NextRequest, NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guardWebApiCsrf } from '@/lib/security/csrf';

// Exercises the exported route wrappers through the real withSessionAuth and
// app-session verifier with signed tokens (synthetic ids only), plus the real
// Web CSRF guard for the shared tuturuuu.com/contacts origin.

const mocks = vi.hoisted(() => ({
  adminClient: { from: () => undefined },
  handle: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('../staff-parent-portal', () => ({
  handleStaffParentPortal: mocks.handle,
}));
vi.mock('../staff-classes', () => ({ handleStaffClasses: mocks.handle }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => mocks.adminClient,
  createClient: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: null }, error: null }),
      getUser: async () => ({ data: { user: null }, error: null }),
    },
  }),
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => '203.0.113.9',
  isIPBlocked: async () => null,
  recordApiAuthFailure: vi.fn(),
}));
vi.mock(
  '@tuturuuu/utils/abuse-protection/backend-rate-limit',
  async (load) => ({
    ...(await load<object>()),
    cascadeBackendRateLimitToProxyBan: async () => null,
    isBackendRateLimitError: () => false,
  })
);
vi.mock('@tuturuuu/utils/abuse-protection/edge-trust', () => ({
  writeVerifiedSessionCacheForSubjects: async () => undefined,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  checkUserSuspension: async () => ({ suspended: false }),
}));
vi.mock('@tuturuuu/utils/ai-temp-auth', () => ({
  validateAiTempAuthRequest: async () => ({ status: 'missing' }),
}));
vi.mock('@tuturuuu/utils/api-proxy-guard', () => ({
  hasAuthenticatedApiSession: () => false,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true, headers: {} }),
}));
vi.mock('@/lib/abuse-risk', () => ({
  enforceAdaptiveStepUpChallenge: async () => null,
  getAdaptiveRateLimitConfig: (config: unknown) => ({
    config,
    decision: { adjustedMaxRequests: 0 },
  }),
  recordResponseAbuseSignal: async () => undefined,
  resolveWebAbuseDecision: async () => ({
    decisionSource: 'test',
    reasons: [],
    subjectKey: 'user:synthetic',
    subjects: [],
    tier: 'standard',
    trustMultiplier: 1,
  }),
}));

import { GET as families } from '../classes/[classId]/route';
import { GET as classes } from '../classes/route';
import { POST as publishMany } from '../publish/route';
import { POST as withdrawMany } from '../withdraw/route';
import { POST as comment } from './[verificationId]/comments/route';
import { GET as invoice } from './[verificationId]/invoices/[invoiceId]/route';
import { POST as publish } from './[verificationId]/publish/route';
import { GET as report } from './[verificationId]/reports/[reportId]/route';
import { POST as revoke } from './[verificationId]/revoke/route';
import { GET as preview } from './[verificationId]/route';
import { GET as list, POST as verify } from './route';

const WS = '00000000-0000-4000-8000-0000000000a1';
const VERIFICATION = '00000000-0000-4000-8000-0000000000b2';
const ITEM = '00000000-0000-4000-8000-0000000000d4';
const USER = '00000000-0000-4000-8000-0000000000c3';

const routes = {
  list: { handler: list, method: 'GET', suffix: '' },
  preview: { handler: preview, method: 'GET', suffix: `/${VERIFICATION}` },
  report: {
    handler: report,
    method: 'GET',
    suffix: `/${VERIFICATION}/reports/${ITEM}`,
  },
  invoice: {
    handler: invoice,
    method: 'GET',
    suffix: `/${VERIFICATION}/invoices/${ITEM}`,
  },
  comment: {
    handler: comment,
    method: 'POST',
    suffix: `/${VERIFICATION}/comments`,
  },
  publish: {
    handler: publish,
    method: 'POST',
    suffix: `/${VERIFICATION}/publish`,
  },
  revoke: {
    handler: revoke,
    method: 'POST',
    suffix: `/${VERIFICATION}/revoke`,
  },
  verify: { handler: verify, method: 'POST', suffix: '' },
  classes: { handler: classes, method: 'GET', suffix: '/../classes' },
  families: { handler: families, method: 'GET', suffix: `/../classes/${ITEM}` },
  publishMany: {
    handler: publishMany,
    method: 'POST',
    suffix: '/../publish',
  },
  withdrawMany: {
    handler: withdrawMany,
    method: 'POST',
    suffix: '/../withdraw',
  },
} as const;

function path(suffix: string) {
  return `/api/v1/workspaces/${WS}/parent-portal/families${suffix}`;
}

function sessionRequest(
  name: keyof typeof routes,
  token: string,
  origin = 'https://tuturuuu.com'
) {
  const { method, suffix } = routes[name];
  return new NextRequest(`https://tuturuuu.com${path(suffix)}`, {
    body: method === 'POST' ? '{}' : undefined,
    headers: {
      'content-type': 'application/json',
      cookie: `${APP_SESSION_COOKIE_NAME}=${token}`,
      origin,
    },
    method,
  });
}

function call(name: keyof typeof routes, request: NextRequest) {
  const params = routes[name].suffix
    ? {
        classId: ITEM,
        invoiceId: ITEM,
        reportId: ITEM,
        verificationId: VERIFICATION,
        wsId: WS,
      }
    : { wsId: WS };
  return (routes[name].handler as (...args: unknown[]) => Promise<Response>)(
    request,
    { params: Promise.resolve(params) }
  );
}

function token(targetApp: string, originApp?: string) {
  return createAppSessionToken({
    email: 'staff@example.test',
    originApp,
    targetApp,
    userId: USER,
  } as Parameters<typeof createAppSessionToken>[0]).token;
}

beforeEach(() => {
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'synthetic-test-secret');
  mocks.handle
    .mockReset()
    .mockImplementation(async () => NextResponse.json({ ok: true }));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Contacts staff parent-portal admission', () => {
  it.each(Object.keys(routes) as (keyof typeof routes)[])(
    'admits a verified Contacts app session on %s',
    async (name) => {
      const response = await call(
        name,
        sessionRequest(name, token('contacts'))
      );
      expect(response.status).toBe(200);
      expect(mocks.handle).toHaveBeenCalledTimes(1);
      expect(mocks.handle.mock.calls[0]?.[1]).toMatchObject({ id: USER });
      expect(mocks.handle.mock.calls[0]?.[2]).toBe(WS);
    }
  );

  it.each(Object.keys(routes) as (keyof typeof routes)[])(
    'refuses another app audience on %s before the handler runs',
    async (name) => {
      const response = await call(name, sessionRequest(name, token('mail')));
      expect(response.status).toBe(401);
      expect(mocks.handle).not.toHaveBeenCalled();
    }
  );

  it.each(Object.keys(routes) as (keyof typeof routes)[])(
    'refuses a signed-out request on %s before the handler runs',
    async (name) => {
      const response = await call(name, sessionRequest(name, ''));
      expect(response.status).toBe(401);
      expect(mocks.handle).not.toHaveBeenCalled();
    }
  );

  it('refuses a CLI-originated Contacts session', async () => {
    const response = await call(
      'publish',
      sessionRequest('publish', token('contacts', 'cli'))
    );
    expect(response.status).toBe(401);
    expect(mocks.handle).not.toHaveBeenCalled();
  });

  it('refuses a token signed with another secret', async () => {
    const forged = token('contacts');
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', 'rotated-test-secret');
    const response = await call('verify', sessionRequest('verify', forged));
    expect(response.status).toBe(401);
    expect(mocks.handle).not.toHaveBeenCalled();
  });
});

describe('shared-origin CSRF for staff mutations (no Contacts exception)', () => {
  const mutations = ['verify', 'comment', 'publish', 'revoke'] as const;
  const configuredOrigin = 'https://tuturuuu.com';

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each(mutations)(
    'admits %s from the tuturuuu.com/contacts mount',
    (name) => {
      const request = sessionRequest(name, token('contacts'));
      request.headers.set('sec-fetch-site', 'same-origin');
      expect(
        guardWebApiCsrf(request, { configuredOrigin, mode: 'enforce' })
      ).toBeNull();
    }
  );

  it.each(mutations)(
    'refuses %s from the retired contacts.tuturuuu.com origin',
    (name) => {
      const request = sessionRequest(
        name,
        token('contacts'),
        'https://contacts.tuturuuu.com'
      );
      request.headers.set('sec-fetch-site', 'same-site');
      expect(
        guardWebApiCsrf(request, { configuredOrigin, mode: 'enforce' })?.status
      ).toBe(403);
    }
  );
});
