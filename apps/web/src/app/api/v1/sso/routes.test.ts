// @vitest-environment node
vi.mock('server-only', () => ({}));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BrowserState,
  cookieName,
  opaque,
  seal,
  unseal,
} from '@/lib/sso/browser-state';
import { configuration, hash } from '@/lib/sso/config';
import { managementPrincipal } from '@/lib/sso/identity';
import { adminClient, snapshot } from '@/lib/sso/store';
import {
  fixture,
  serviceProvider,
} from '../../../../../../../packages/sso/src/__tests__/fixture';
import ConsentPage from '../../../[locale]/(auth)/sso/consent/page';
import { GET as metadata } from './saml/[clientId]/metadata/route';
import { POST as postStart, GET as start } from './saml/[clientId]/sso/route';
import {
  actorId,
  type Browser,
  base,
  clientId,
  context,
  listCertificates,
  origin,
  postedResponse,
  type SsoWorld,
  ssoWorld,
  subject,
} from './sso-world.fixture';
import { POST as decision } from './transactions/[transactionId]/decision/route';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
  getClaims: vi.fn(),
  getUserById: vi.fn(),
  updateUserById: vi.fn(),
  cloudflare: vi.fn(),
  limiter: vi.fn(),
  cookies: vi.fn(),
  headers: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: mocks.rpc,
    auth: {
      admin: {
        getUserById: mocks.getUserById,
        updateUserById: mocks.updateUserById,
      },
    },
  }),
}));
vi.mock('@tuturuuu/supabase/request/server', () => ({
  createRequestClient: async () => ({
    auth: { getUser: mocks.getUser, getClaims: mocks.getClaims },
  }),
}));
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
  headers: mocks.headers,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('../../../[locale]/(auth)/sso/consent/reauthenticate', () => ({
  // The page hands its explanation to the reauthenticate card.
  Reauthenticate: ({ description }: { description?: string }) =>
    description ?? null,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.limiter }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

let w: SsoWorld;
beforeAll(async () => {
  w = await ssoWorld(mocks);
});
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  w.reset();
});
describe('disabled Web route exports', () => {
  it.each(['', 'false'])(
    'all endpoints deny flag=%s before any store access',
    async (flag) => {
      vi.stubEnv('SSO_SAML_ENABLED', flag);
      expect(
        (await metadata(new NextRequest(`${base}/metadata`), context)).status
      ).toBe(404);
      expect(
        (await start(new NextRequest(`${base}/sso`), context)).status
      ).toBe(404);
      expect(
        (
          await postStart(
            new NextRequest(`${base}/sso`, { method: 'POST' }),
            context
          )
        ).status
      ).toBe(404);
      expect(
        (
          await decision(new NextRequest(origin, { method: 'POST' }), {
            params: Promise.resolve({ transactionId: opaque() }),
          })
        ).status
      ).toBe(404);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
});
describe('admission and metadata', () => {
  it('serves public certificate metadata without private key', async () => {
    const response = await metadata(
      new NextRequest(`${base}/metadata`),
      context
    );
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('PRIVATE KEY');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('publishes a pending rollover certificate after the signing one', async () => {
    const next = fixture().certificate;
    const pending = {
      kid: 'next',
      status: 'pending',
      public_certificate: next,
    };
    w.metadataKeys = [w.snapshot.key, { ...w.snapshot.key, ...pending }];
    listCertificates([w.f.certificate, next]);
    const res = await metadata(new NextRequest(`${base}/metadata`), context);
    const body = await res.text();
    const at = (pem: string) =>
      body.indexOf(pem.replace(/-----[^-]+-----|\s/g, ''));
    expect([
      res.status,
      at(w.f.certificate) > -1,
      at(next) > at(w.f.certificate),
    ]).toEqual([200, true, true]);
  });
  it('rejects an unknown route client', async () => {
    expect(
      (
        await start(new NextRequest(`${base}/sso?${w.samlForm()}`), {
          params: Promise.resolve({ clientId: randomUUID() }),
        })
      ).status
    ).toBe(403);
  });
  it.each(['issuer', 'ACS'])(
    'rejects %s mismatch before reservation',
    async (kind) => {
      const xml = w.f
        .requestXml()
        .replace(w.f.idp.ssoUrl, `${base}/sso`)
        .replace(
          kind === 'issuer' ? w.f.profile.entityId : w.f.profile.acsUrl,
          kind === 'issuer' ? 'urn:unknown' : 'https://evil.example.test/acs'
        );
      expect(
        (
          await start(
            new NextRequest(`${base}/sso?${w.samlForm('redirect', xml)}`),
            context
          )
        ).status
      ).toBe(503);
      expect(
        mocks.rpc.mock.calls.some(([name]) => name === 'sso_create_transaction')
      ).toBe(false);
    }
  );
  it('admits cross-site POST without an ambient cookie and resumes via a secure host cookie', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthSessionMissingError' },
    });
    const response = await postStart(
      new NextRequest(`${base}/sso`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: w.samlForm('post'),
      }),
      context
    );
    expect(response.status).toBe(303);
    const cookie = response.headers.get('set-cookie') ?? '';
    for (const attribute of [
      '__Host-sso-',
      'HttpOnly',
      'Secure',
      'SameSite=lax',
      'Path=/',
    ])
      expect(cookie).toContain(attribute);
  });
  it.each(['secret', 'schema', 'rate store'])(
    'fails closed on missing %s',
    async (kind) => {
      if (kind === 'secret') vi.stubEnv('SSO_SAML_TRANSACTION_SECRET', '');
      if (kind === 'schema') w.failRpc = 'sso_issuance_snapshot';
      if (kind === 'rate store')
        mocks.limiter.mockResolvedValue({ allowed: false });
      expect(
        (await start(new NextRequest(`${base}/sso?${w.samlForm()}`), context))
          .status
      ).toBe(503);
    }
  );
});
describe('browser decisions and signed response', () => {
  it('posts a doubly signed response only to the registered ACS, accepted by Node-SAML', async () => {
    const b = await w.browser();
    const response = await w.decide(b);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`action="${w.f.profile.acsUrl}"`);
    const spFixture = {
      ...w.f,
      idp: { ...w.f.idp, entityId: `${base}/metadata`, ssoUrl: `${base}/sso` },
    };
    const accepted = await (
      await serviceProvider(spFixture)
    ).accept(postedResponse(html));
    expect(accepted.nameID).toBe(subject);
    expect(w.events).toEqual(['approved', 'signed']);
    expect(response.headers.get('content-security-policy')).toContain(
      `form-action ${w.f.profile.acsUrl}`
    );
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect((await w.decide(b)).status).toBe(503);
  });
  it('denies with durable consent and no signed response', async () => {
    const response = await w.decide(await w.browser(), 'deny');
    expect(response.status).toBe(303);
    expect(w.events).toEqual(['denied']);
    expect(response.headers.get('location')).toContain('denied=1');
  });
  it.each([
    'unassigned',
    'guest',
    'removed member',
    'session without MFA',
    'ended session',
    'removed factor',
    'recovery',
    'unconfirmed email',
    'audit outage',
  ])('denies %s', async (kind) => {
    const b = await w.browser();
    if (kind === 'unassigned') w.assigned = false;
    if (kind === 'guest' || kind === 'removed member') w.member = false;
    if (kind === 'session without MFA') await w.withoutMfa();
    // Its cookie and token still carry the authenticator check.
    if (kind === 'ended session')
      mocks.getUser.mockResolvedValue({
        data: { user: null },
        error: { name: 'AuthSessionMissingError' },
      });
    if (kind === 'removed factor') w.factor = null;
    if (kind === 'recovery') {
      const user = (await mocks.getUserById()).data.user;
      mocks.getUserById.mockResolvedValue({
        data: {
          user: {
            ...user,
            app_metadata: {
              tuturuuu_required_mfa: {
                required: true,
                recoveryInProgress: true,
              },
            },
          },
        },
        error: null,
      });
    }
    if (kind === 'unconfirmed email') {
      const user = (await mocks.getUserById()).data.user;
      mocks.getUserById.mockResolvedValue({
        data: { user: { ...user, email_confirmed_at: null } },
      });
    }
    if (kind === 'audit outage') w.failRpc = 'sso_finalize_issuance';
    const response = await w.decide(b);
    const error =
      kind === 'audit outage'
        ? 'unavailable'
        : ['session without MFA', 'removed factor', 'recovery'].includes(kind)
          ? 'mfa_required'
          : 'forbidden';
    expect(response.status).toBe(kind === 'audit outage' ? 503 : 403);
    expect(await response.clone().json()).toEqual({ error: `sso_${error}` });
    if (
      [
        'session without MFA',
        'ended session',
        'removed factor',
        'recovery',
      ].includes(kind)
    ) {
      expect(
        mocks.rpc.mock.calls.some(([name]) =>
          [
            'sso_record_consent',
            'sso_consume_transaction',
            'sso_finalize_issuance',
          ].includes(name)
        )
      ).toBe(false);
    }
    expect(await response.text()).not.toContain('SAMLResponse');
    expect(w.events).not.toContain('signed');
  });
  it('rejects cross-origin decisions', async () => {
    expect(
      (
        await w.decide(await w.browser(), 'approve', {
          origin: 'https://evil.example.test',
        })
      ).status
    ).toBe(403);
  });
  async function consentPage(b: Browser) {
    mocks.cookies.mockResolvedValue({
      get: () => ({ value: b.cookie.slice(b.cookie.indexOf('=') + 1) }),
    });
    mocks.headers.mockResolvedValue(new Headers({ cookie: b.cookie }));
    return renderToStaticMarkup(
      await ConsentPage({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({ transaction: b.handle }),
      })
    );
  }
  async function switchSession(userId: string, sessionId: string) {
    const user = { ...(await mocks.getUserById()).data.user, id: userId };
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    mocks.getUserById.mockResolvedValue({ data: { user }, error: null });
    const claims = {
      ...(await mocks.getClaims()).data.claims,
      sub: userId,
      session_id: sessionId,
    };
    mocks.getClaims.mockResolvedValue({ data: { claims }, error: null });
    return { userId, sessionId };
  }
  it('the otherwise-valid factor and recovery fixture renders consent and issues', async () => {
    const b = await w.browser();
    expect(await consentPage(b)).toContain('name="csrf"');
    expect((await w.decide(b)).status).toBe(200);
    expect(w.events).toEqual(['approved', 'signed']);
  });
  it('asks for no new code while the session that passed MFA lives, and states the real time', async () => {
    w.mfaTime -= 8 * 3600;
    const b = await w.browser();
    const page = await consentPage(b);
    expect(page).toContain('name="csrf"');
    expect(page).not.toContain('authentication_required');
    const response = await w.decide(b);
    expect(response.status).toBe(200);
    expect(postedResponse(await response.text())).toContain(
      `AuthnInstant="${new Date(w.mfaTime * 1000).toISOString()}"`
    );
    expect(w.events).toEqual(['approved', 'signed']);
  });
  it.each(['other account', 'new session'])(
    'the switched %s can issue when starting a fresh SP transaction',
    async (kind) => {
      const actor = await switchSession(
        kind === 'other account' ? randomUUID() : actorId,
        'replacement'
      );
      const b = await w.browser();
      expect(await consentPage(b)).toContain('name="csrf"');
      expect((await w.decide(b, 'approve', {}, actor)).status).toBe(200);
      expect(w.events).toEqual(['approved', 'signed']);
    }
  );
  it.each(['other account', 'new session'])(
    'denies a reloaded consent page after switching to %s',
    async (kind) => {
      const b = await w.browser();
      expect(w.starterBinding).toBe(hash(`${actorId}:session`));
      // Switching before the first consent load must also preserve the starter.
      const actor = await switchSession(
        kind === 'other account' ? randomUUID() : actorId,
        'replacement'
      );
      expect(await consentPage(b)).toContain('denied');
      expect(await consentPage(b)).not.toContain('name="csrf"');
      expect(w.events).toEqual(['failed']);
      const response = await w.decide(b, 'approve', {}, actor);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'sso_unavailable' });
      expect(w.events).not.toContain('approved');
    }
  );
  it.each(['other account', 'new session'])(
    'denies a fresh decision token for %s without a page reload',
    async (kind) => {
      const b = await w.browser();
      expect(await consentPage(b)).toContain('name="csrf"');
      const actor = await switchSession(
        kind === 'other account' ? randomUUID() : actorId,
        'replacement'
      );
      const response = await w.decide(b, 'approve', {}, actor);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'sso_session_changed' });
      expect(w.events).toEqual(['failed']);
    }
  );
  it('binds a signed-out start to the first authenticated continuation', async () => {
    const user = (await mocks.getUser()).data.user;
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthSessionMissingError' },
    });
    const b = await w.browser();
    expect(w.starterBinding).toBeNull();
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    expect(await consentPage(b)).toContain('name="csrf"');
    expect(w.starterBinding).toBe(hash(`${actorId}:session`));
    expect((await w.decide(b)).status).toBe(200);
  });
  it('claims a signed-out transaction before asking its first authenticated viewer for MFA', async () => {
    const user = (await mocks.getUser()).data.user;
    const claims = (await mocks.getClaims()).data.claims;
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const b = await w.browser();
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    await w.withoutMfa();
    expect(await consentPage(b)).toContain('authentication_required');
    expect(w.starterBinding).toBe(hash(`${actorId}:session`));
    mocks.getClaims.mockResolvedValue({ data: { claims }, error: null });
    await switchSession(randomUUID(), 'another-session');
    expect(await consentPage(b)).toContain('denied');
    expect(w.events).toEqual(['failed']);
  });
  it('rejects missing browser binding', async () => {
    expect(
      (await w.decide(await w.browser(), 'approve', { cookie: '' })).status
    ).toBe(403);
  });
  it('rejects expired and swapped encrypted transaction state', async () => {
    const b = await w.browser();
    const state: BrowserState = {
      ...b.state,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    };
    b.cookie = `${cookieName(b.handle)}=${await seal(state, configuration())}`;
    expect((await w.decide(b)).status).toBe(503);
    await expect(
      unseal(await seal(b.state, configuration()), opaque(), configuration())
    ).rejects.toThrow();
  });
});

describe('management assurance and persisted SP trust', () => {
  it('allows verified managers without external identity display names', async () => {
    const live = (await mocks.getUserById()).data.user;
    mocks.getUserById.mockResolvedValue({
      data: { user: { ...live, user_metadata: {} } },
      error: null,
    });
    await expect(
      managementPrincipal(new NextRequest(origin), await adminClient())
    ).resolves.toEqual({ userId: actorId, mfaAt: w.mfaTime });
  });
  it('denies a manager after removing the verified factor', async () => {
    w.factor = null;
    await expect(
      managementPrincipal(new NextRequest(origin), await adminClient())
    ).rejects.toMatchObject({ code: 'mfa_required' });
  });
  it('uses the stored required signature policy and certificate', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ...w.row(),
        member: true,
        assigned: true,
        saml: {
          ...w.row().saml,
          request_signing_mode: 'required',
          sp_certificate: w.f.certificate,
        },
      },
      error: null,
    });
    const current = await snapshot(
      await adminClient(),
      configuration(),
      clientId
    );
    expect(current.profile.requestSigning).toEqual({
      mode: 'required',
      certificate: w.f.certificate,
    });
  });
  it.each([undefined, null])(
    'fails closed when no request-signature policy is stored (%s)',
    async (request_signing_mode) => {
      mocks.rpc.mockResolvedValue({
        data: {
          ...w.row(),
          member: true,
          assigned: true,
          saml: { ...w.row().saml, request_signing_mode },
        },
        error: null,
      });
      await expect(
        snapshot(await adminClient(), configuration(), clientId)
      ).rejects.toThrow();
    }
  );
  it('fails closed on a required stored signature policy without a valid certificate', async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        ...w.row(),
        member: true,
        assigned: true,
        saml: {
          ...w.row().saml,
          request_signing_mode: 'required',
          sp_certificate: null,
        },
      },
      error: null,
    });
    await expect(
      snapshot(await adminClient(), configuration(), clientId)
    ).rejects.toThrow();
  });
});
