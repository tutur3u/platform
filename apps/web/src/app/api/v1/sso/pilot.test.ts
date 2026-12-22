// @vitest-environment node
vi.mock('server-only', () => ({}));

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfFor } from '@/lib/sso/browser-state';
import { serviceProvider } from '../../../../../../../packages/sso/src/__tests__/fixture';
import ConsentPage from '../../../[locale]/(auth)/sso/consent/page';
import { GET as metadata } from './saml/[clientId]/metadata/route';
import {
  actorId,
  type Browser,
  base,
  context,
  origin,
  postedResponse,
  type SsoWorld,
  ssoWorld,
  subject,
} from './sso-world.fixture';
import { POST as supplyName } from './transactions/[transactionId]/name/route';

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
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.limiter }));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => {},
}));

const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
let w: SsoWorld;
beforeAll(async () => {
  w = await ssoWorld(mocks);
});
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  w.reset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const called = (name: string) =>
  mocks.rpc.mock.calls.some(([rpc]) => rpc === name);
const readMetadata = () =>
  metadata(new NextRequest(`${base}/metadata`), context);
/** Signs in and has an independent service provider check the response. */
async function accepted() {
  const response = await w.decide(await w.browser());
  expect(response.status).toBe(200);
  const { saml } = w.snapshot;
  const provider = await serviceProvider({
    ...w.f,
    profile: {
      ...w.f.profile,
      entityId: saml.entity_id,
      acsUrl: saml.acs_urls[0] ?? '',
    },
    idp: { ...w.f.idp, entityId: `${base}/metadata`, ssoUrl: `${base}/sso` },
  } as typeof w.f);
  return provider.accept(postedResponse(await response.text()));
}
async function refused(status: number, error: string) {
  const response = await w.decide(await w.browser());
  expect(response.status).toBe(status);
  const text = await response.text();
  expect(JSON.parse(text)).toEqual({ error: `sso_${error}` });
  expect(w.events).not.toContain('signed');
}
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

describe('a service provider with an opaque entity ID', () => {
  beforeEach(() => {
    w.snapshot.saml.entity_id = 'opaqueEntity0123456789';
    w.snapshot.saml.acs_urls = [
      'https://sp.example.test/sso/saml/acs/opaqueEntity0123456789',
    ];
  });
  it('accepts a persistent NameID', async () => {
    const profile = await accepted();
    expect(profile.nameID).toBe(subject);
    expect(profile.attributes).toMatchObject({
      email: 'member@example.test',
    });
  });
  it('accepts the email NameID when the client selects it', async () => {
    w.snapshot.saml.name_id_format = EMAIL_FORMAT;
    const profile = await accepted();
    expect(profile.nameIDFormat).toBe(EMAIL_FORMAT);
    expect(profile.nameID).toBe('member@example.test');
    expect(await (await readMetadata()).text()).toContain(
      `<md:NameIDFormat>${EMAIL_FORMAT}</md:NameIDFormat>`
    );
  });
});

describe('who can sign in', () => {
  it.each([
    'person@sub.example.test',
    'person@example.test.evil.test',
    'person@notexample.test',
    'person@example.tes',
    'person@examp1e.test',
    'person@exаmple.test',
  ])('refuses the address %s outside the exact domain', async (email) => {
    w.signIn({ email });
    const response = await w.decide(await w.browser());
    expect(response.status).toBeGreaterThanOrEqual(403);
    expect(called('sso_record_consent')).toBe(false);
    expect(called('sso_consume_transaction')).toBe(false);
  });
  it('refuses an unconfirmed address', async () => {
    w.signIn({ email_confirmed_at: null });
    await refused(403, 'forbidden');
    expect(called('sso_consume_transaction')).toBe(false);
  });
  it.each([
    ['a changed address awaiting approval', false],
    ['a database without the approved-address check', undefined],
  ])('refuses %s and says so on the page', async (_, emailApproved) => {
    w.emailApproved = emailApproved;
    expect(await consentPage(await w.browser())).toContain(
      'email_review_required'
    );
    await refused(403, 'email_review_required');
    expect(called('sso_consume_transaction')).toBe(false);
  });
  it('refuses an address changed after consent', async () => {
    const b = await w.browser();
    w.confirmed = { email: 'changed@example.test' };
    expect((await w.decide(b)).status).toBe(503);
    expect(w.events).toEqual(['approved', 'failed']);
  });
  it('refuses a workspace member nobody named', async () => {
    w.assigned = false;
    await refused(403, 'forbidden');
  });
});

describe('metadata while sign-in is refused', () => {
  it('answers an anonymous fetch with the signer stopped and nobody named', async () => {
    w.fence = 'stopped';
    w.assigned = false;
    w.member = false;
    mocks.getUser.mockRejectedValue(new Error('metadata read a session'));
    mocks.cloudflare.mockImplementation(() => {
      throw new Error('metadata read the signer');
    });
    const response = await readMetadata();
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml).toContain(`entityID="${base}/metadata"`);
    expect(xml).not.toContain('member@example.test');
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
  it('needs no signer configuration', async () => {
    vi.stubEnv('SSO_SIGNER_REQUEST_KEY', '');
    vi.stubEnv('SSO_SIGNER_PERMIT_KEY', '');
    expect((await readMetadata()).status).toBe(200);
  });
  it('is unavailable to everyone when the client is disabled', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    expect((await readMetadata()).status).toBe(403);
  });
});

describe('the signer Worker', () => {
  it.each([
    'binding',
    'context',
    'request key',
    'permit key',
    'bad permit key',
  ])('refuses before consent is spent without a usable %s', async (kind) => {
    if (kind === 'binding') mocks.cloudflare.mockReturnValue({ env: {} });
    if (kind === 'context')
      mocks.cloudflare.mockImplementation(() => {
        throw new Error('no context');
      });
    if (kind === 'request key') vi.stubEnv('SSO_SIGNER_REQUEST_KEY', 'short');
    if (kind === 'permit key') vi.stubEnv('SSO_SIGNER_PERMIT_KEY', '');
    if (kind === 'bad permit key')
      vi.stubEnv('SSO_SIGNER_PERMIT_KEY', 'bm90LWEta2V5');
    await refused(503, 'unavailable');
    expect(called('sso_record_consent')).toBe(false);
    expect(called('sso_consume_transaction')).toBe(false);
  });
  it('issues nothing while it is stopped', async () => {
    w.fence = 'stopped';
    await refused(503, 'unavailable');
    expect(w.events).toEqual(['approved', 'failed']);
  });
  it.each([
    ['subject', { subject: 'cd'.repeat(32) }],
    ['name', { given_name: 'Other' }],
    ['ACS', { acs_url: 'https://evil.example.test/acs' }],
    ['request', { in_response_to: '_other' }],
    ['NameID format', { name_id_format: EMAIL_FORMAT }],
    ['schema', { name_id_format: undefined }],
  ])('refuses when its own %s read differs', async (_, confirmed) => {
    w.confirmed = confirmed;
    await refused(503, 'unavailable');
    expect(w.events).toEqual(['approved', 'failed']);
  });
  it('logs a code and a correlation ID, never the person', async () => {
    w.fence = 'stopped';
    await refused(503, 'unavailable');
    const lines = JSON.stringify([
      ...vi.mocked(console.error).mock.calls,
      ...vi.mocked(console.warn).mock.calls,
    ]);
    expect(lines).toContain('stopped');
    expect(lines).not.toMatch(/member@|Given|Family|abab/);
  });
  it('keeps private-key signing out of the Web source', () => {
    const root = join(__dirname, '../../../../../src');
    const offenders = readdirSync(root, { recursive: true })
      .map(String)
      .filter(
        (file) => /\.tsx?$/.test(file) && !/\.(test|fixture)\./.test(file)
      )
      .filter((file) =>
        /@tuturuuu\/sso\/node-signer|SSO_SAML_SIGNING_KEY|SSO_SIGNING_KEY_/.test(
          readFileSync(join(root, file), 'utf8')
        )
      );
    expect(offenders).toEqual([]);
  });
});

describe('a missing name', () => {
  const unnamed = { user_metadata: { given_name: 'Given' } };
  const submit = async (
    b: Browser,
    fields: Record<string, string> = {},
    headers: Record<string, string> = {}
  ) =>
    supplyName(
      new NextRequest(`${origin}api/v1/sso/transactions/${b.handle}/name`, {
        method: 'POST',
        headers: {
          cookie: b.cookie,
          origin: new URL(origin).origin,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body: new URLSearchParams({
          csrf: csrfFor(b.state, { userId: actorId, sessionId: 'session' }),
          locale: 'en',
          given_name: ' Given ',
          family_name: 'Family',
          ...fields,
        }),
      }),
      { params: Promise.resolve({ transactionId: b.handle }) }
    );

  it.each([{}, { given_name: 'Given' }, { given_name: ' ', family_name: 'F' }])(
    'refuses issuance and never invents one (%j)',
    async (user_metadata) => {
      w.signIn({ user_metadata: { full_name: 'Full Name', ...user_metadata } });
      await refused(403, 'name_required');
      expect(called('sso_consume_transaction')).toBe(false);
    }
  );
  it('asks for it, stores what the person typed and continues the sign-in', async () => {
    w.signIn(unnamed);
    const b = await w.browser();
    const page = await consentPage(b);
    expect(page).toContain('name_required');
    expect(page).toContain(`/api/v1/sso/transactions/${b.handle}/name`);
    expect(page).not.toContain('value="approve"');
    const response = await submit(b);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      `${origin}en/sso/consent?transaction=${b.handle}`
    );
    expect(mocks.updateUserById).toHaveBeenCalledExactlyOnceWith(actorId, {
      user_metadata: { given_name: 'Given', family_name: 'Family' },
    });
    expect(await consentPage(b)).toContain('value="approve"');
    expect((await w.decide(b)).status).toBe(200);
  });
  it.each([
    'an existing name',
    'another origin',
    'a wrong CSRF token',
    'a blank name',
    'an extra field',
    'an unnamed person',
    'an unapproved address',
    'stale MFA',
    'a missing cookie',
  ])('stores nothing with %s', async (kind) => {
    w.signIn(unnamed);
    const b = await w.browser();
    if (kind === 'an existing name') w.signIn({});
    if (kind === 'an unnamed person') w.assigned = false;
    if (kind === 'an unapproved address') w.emailApproved = false;
    if (kind === 'stale MFA') w.mfaTime -= 601;
    const response = await submit(
      b,
      kind === 'a wrong CSRF token'
        ? { csrf: 'x' }
        : kind === 'a blank name'
          ? { given_name: '  ' }
          : kind === 'an extra field'
            ? { email: 'other@example.test' }
            : {},
      kind === 'another origin'
        ? { origin: 'https://evil.example.test' }
        : kind === 'a missing cookie'
          ? { cookie: '' }
          : {}
    );
    expect(response.status).toBeGreaterThanOrEqual(403);
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });
});
