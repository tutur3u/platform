import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  createExternalLinkReadToken,
  verifyAppCoordinationToken,
} from '@tuturuuu/utils/app-coordination-token';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { introspectUpskiiQaProof, requestUpskiiQaProof } from './qa-proof';
import { UPSKII_QA_PROOF_SCOPE } from './qa-proof-contract';

const fixture = vi.hoisted(() => ({
  origin: vi.fn(),
  findById: vi.fn(),
  staff: vi.fn(),
  expiry: vi.fn(),
  listUsers: vi.fn(),
}));
vi.mock('./content', () => ({ upskiiApiOrigin: fixture.origin }));
vi.mock('./link-store', () => ({
  createExternalAccountLinkStore: () => ({ findById: fixture.findById }),
}));
vi.mock('@/lib/qa-test-users/store', () => ({
  createQaStore: () => ({ listUsers: fixture.listUsers }),
}));
vi.mock('./qa-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./qa-access')>()),
  getUpskiiQaExpiry: fixture.expiry,
}));
vi.mock('@tuturuuu/utils/qa-test-account', () => ({
  isActiveQaStaffHost: fixture.staff,
}));

const tuple = {
  operationId: '23000000-0000-4000-8000-000000000001',
  classId: '23000000-0000-4000-8000-000000000002',
  tuturuuuUserId: '23000000-0000-4000-8000-000000000003',
  upskiiUserId: '23000000-0000-4000-8000-000000000004',
  linkId: '23000000-0000-4000-8000-000000000005',
};
const scopes = [
  UPSKII_QA_PROOF_SCOPE,
  `operation:${tuple.operationId}`,
  `class:${tuple.classId}`,
  `teacher:${tuple.upskiiUserId}`,
  `link:${tuple.linkId}`,
];
const admin = {
  auth: {
    admin: {
      getUserById: async () => ({
        data: { user: { id: tuple.tuturuuuUserId } },
      }),
    },
  },
} as unknown as TypedSupabaseClient;
const now = Date.parse('2026-11-28T12:00:00Z');
const fetchProof = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv(
    'TUTURUUU_APP_COORDINATION_SECRET',
    'fixture-only-coordination-key'
  );
  vi.stubGlobal('fetch', fetchProof);
  fixture.origin.mockReturnValue('https://upskii.example.test');
  fixture.findById.mockResolvedValue({
    user_id: tuple.tuturuuuUserId,
    external_subject: tuple.upskiiUserId,
    external_email: 'qa-fleet+fixture@tuturuuu.com',
    revoked_at: null,
  });
  fixture.staff.mockReturnValue(true);
  fixture.expiry.mockResolvedValue(now + 120_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function mint(
  targetApp: string,
  expiresInSeconds: number,
  tokenScopes = scopes
) {
  return createExternalLinkReadToken({
    userId: tuple.tuturuuuUserId,
    scopes: tokenScopes,
    targetApp,
    expiresInSeconds,
  }).token;
}

it('introspects only an external-link token bound to the exact proof tuple', async () => {
  const token = mint('upskii', 60);
  expect(verifyAppCoordinationToken(token).ok).toBe(false);
  await expect(introspectUpskiiQaProof(admin, token)).resolves.toMatchObject({
    ...tuple,
    active: true,
    audience: 'upskii',
    method: 'POST',
  });
  for (const refused of [
    mint('meet', 60),
    mint('upskii', 61),
    mint('upskii', 60, [...scopes, 'unexpected']),
  ]) {
    await expect(introspectUpskiiQaProof(admin, refused)).resolves.toEqual({
      active: false,
    });
  }
  vi.setSystemTime(now + 60_000);
  await expect(introspectUpskiiQaProof(admin, token)).resolves.toBeNull();
});

function proofResponse(cacheControl: string) {
  return Response.json(
    { ...tuple, expiresAt: new Date(now + 90_000).toISOString() },
    { headers: { 'cache-control': cacheControl } }
  );
}

it('requires HTTPS and a no-store response', async () => {
  fixture.origin.mockReturnValueOnce('http://upskii.example.test');
  await expect(requestUpskiiQaProof(admin, tuple)).resolves.toBeNull();
  expect(fetchProof).not.toHaveBeenCalled();
  fetchProof.mockResolvedValueOnce(proofResponse('private'));
  await expect(requestUpskiiQaProof(admin, tuple)).resolves.toBeNull();
  expect(fetchProof).toHaveBeenCalledWith(
    expect.objectContaining({ protocol: 'https:' }),
    expect.objectContaining({
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
    })
  );
});

it('refuses a malformed JSON proof response', async () => {
  fetchProof.mockResolvedValueOnce(
    new Response('{', { headers: { 'cache-control': 'no-store' } })
  );
  await expect(requestUpskiiQaProof(admin, tuple)).resolves.toBeNull();
});

it('rechecks host entitlement after proof and bounds the grant by the shorter expiry', async () => {
  fixture.expiry
    .mockResolvedValueOnce(now + 120_000)
    .mockResolvedValueOnce(now + 30_000);
  fetchProof.mockResolvedValueOnce(proofResponse('private, no-store'));
  await expect(requestUpskiiQaProof(admin, tuple)).resolves.toBe(now + 30_000);

  fixture.findById
    .mockResolvedValueOnce({
      user_id: tuple.tuturuuuUserId,
      external_subject: tuple.upskiiUserId,
      external_email: 'qa-fleet+fixture@tuturuuu.com',
    })
    .mockResolvedValueOnce(null);
  fetchProof.mockResolvedValueOnce(proofResponse('no-store'));
  await expect(requestUpskiiQaProof(admin, tuple)).resolves.toBeNull();
});

it('bounds QA host expiry by the marker and the matching active ledger row', async () => {
  const { getUpskiiQaExpiry } =
    await vi.importActual<typeof import('./qa-access')>('./qa-access');
  const identity = {
    id: tuple.tuturuuuUserId,
    email_confirmed_at: new Date(now).toISOString(),
    app_metadata: {
      qa_test: true,
      qa_purpose: 'upskii-e2e',
      qa_run: 'fixture',
      qa_expires_at: new Date(now + 60_000).toISOString(),
    },
  };
  const row = {
    userId: identity.id,
    state: 'active',
    purpose: 'upskii-e2e',
    expiresAt: new Date(now + 30_000).toISOString(),
  };
  fixture.listUsers.mockResolvedValueOnce([row]);
  await expect(getUpskiiQaExpiry(admin, identity, now)).resolves.toBe(
    now + 30_000
  );
  expect(fixture.listUsers).toHaveBeenCalledWith('fixture', false);

  fixture.listUsers.mockResolvedValueOnce([{ ...row, state: 'deleting' }]);
  await expect(getUpskiiQaExpiry(admin, identity, now)).resolves.toBeNull();
  fixture.listUsers.mockRejectedValueOnce(
    new Error('fixture ledger unavailable')
  );
  await expect(getUpskiiQaExpiry(admin, identity, now)).resolves.toBeNull();
});
