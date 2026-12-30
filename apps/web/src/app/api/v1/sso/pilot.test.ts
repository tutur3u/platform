// @vitest-environment node
vi.mock('server-only', () => ({}));

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfFor } from '@/lib/sso/browser-state';
import {
  fixture,
  serviceProvider,
} from '../../../../../../../packages/sso/src/__tests__/fixture';
import ConsentPage from '../../../[locale]/(auth)/sso/consent/page';
import { GET as metadata } from './saml/[clientId]/metadata/route';
import { GET as start } from './saml/[clientId]/sso/route';
import {
  actorId,
  type Browser,
  base,
  clientId,
  context,
  fingerprint,
  listCertificates,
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
  vi.spyOn(console, 'info').mockImplementation(() => {});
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

/**
 * The database rows below stand for a certificate written straight through the
 * database functions, as a leaked service role key could do.
 */
describe('a certificate the deployment does not list', () => {
  const foreign = fixture().certificate;
  const body = (pem: string) => pem.replace(/-----[^-]+-----|\s/g, '');
  const row = (kid: string, status: string, public_certificate: string) => ({
    ...w.snapshot.key,
    kid,
    status,
    public_certificate,
  });
  const startLogin = () =>
    start(new NextRequest(`${base}/sso?${w.samlForm()}`), context);

  it.each(['pending', 'retiring'])(
    'never appears in metadata while %s',
    async (status) => {
      w.metadataKeys = [w.snapshot.key, row('foreign', status, foreign)];
      const response = await readMetadata();
      expect(response.status).toBe(200);
      const xml = await response.text();
      expect(xml).toContain(body(w.f.certificate));
      expect(xml).not.toContain(body(foreign));
      expect(xml.match(/<ds:X509Certificate>/g)).toHaveLength(1);
      expect(console.warn).toHaveBeenCalledWith(
        '[sso] certificate left out of metadata',
        'foreign'
      );
    }
  );
  it('stops metadata, start and a login in progress once promoted', async () => {
    const b = await w.browser();
    mocks.rpc.mockClear();
    w.snapshot.key.public_certificate = foreign;
    const response = await readMetadata();
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain(body(foreign));
    expect((await startLogin()).status).toBe(403);
    expect(called('sso_create_transaction')).toBe(false);
    expect((await w.decide(b)).status).toBe(403);
    expect(called('sso_record_consent')).toBe(false);
    expect(called('sso_consume_transaction')).toBe(false);
  });
  it('cannot stop the metadata of a listed certificate', async () => {
    const next = fixture().certificate;
    listCertificates([w.f.certificate, next]);
    w.metadataKeys = [
      w.snapshot.key,
      row('copy', 'pending', w.f.certificate),
      row('foreign', 'pending', foreign),
      row(
        'unreadable',
        'pending',
        '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'
      ),
      row('next', 'pending', next),
      row('next-copy', 'retiring', next),
    ];
    const response = await readMetadata();
    expect(response.status).toBe(200);
    const xml = await response.text();
    expect(xml.match(/<ds:X509Certificate>/g)).toHaveLength(2);
    expect(xml).toContain(body(next));
    expect(xml).not.toContain(body(foreign));
  });
});

describe('a client the deployment does not list', () => {
  const other = randomUUID();
  it.each([
    ['no list', () => vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', ''), 503],
    [
      'an empty list',
      () => vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', '{}'),
      503,
    ],
    [
      'a malformed list',
      () => vi.stubEnv('SSO_SAML_TRUSTED_CERTIFICATES', '{"x":["y"]}'),
      503,
    ],
    [
      'a client without fingerprints',
      () =>
        vi.stubEnv(
          'SSO_SAML_TRUSTED_CERTIFICATES',
          JSON.stringify({ [clientId]: [] })
        ),
      503,
    ],
    [
      'a fingerprint in another form',
      () =>
        vi.stubEnv(
          'SSO_SAML_TRUSTED_CERTIFICATES',
          JSON.stringify({
            [clientId]: [fingerprint(w.f.certificate).toUpperCase()],
          })
        ),
      503,
    ],
    [
      'the certificate listed for another client',
      () => listCertificates([w.f.certificate], other),
      403,
    ],
  ])(
    'gets no metadata, database read or transaction with %s',
    async (_, arrange, status) => {
      arrange();
      const responses = [
        await readMetadata(),
        await start(new NextRequest(`${base}/sso?${w.samlForm()}`), context),
      ];
      expect(responses.map((response) => response.status)).toEqual([
        status,
        status,
      ]);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );
  it('is refused when only another certificate is listed for it', async () => {
    listCertificates([fixture().certificate]);
    expect((await readMetadata()).status).toBe(403);
    expect(
      (await start(new NextRequest(`${base}/sso?${w.samlForm()}`), context))
        .status
    ).toBe(403);
    expect(called('sso_create_transaction')).toBe(false);
  });
  it('cannot finish a login after its entry is removed', async () => {
    const b = await w.browser();
    listCertificates([w.f.certificate], other);
    expect((await w.decide(b)).status).toBe(403);
    expect(called('sso_record_consent')).toBe(false);
    expect(called('sso_consume_transaction')).toBe(false);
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
      vi.stubEnv(
        'SSO_SIGNER_PERMIT_KEY',
        Buffer.from('not-a-key').toString('base64url')
      );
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
  it.each(['member@other.test', 'member@notexample.test'])(
    'refuses %s after a manager widened the approved domains to include it',
    async (email) => {
      w.snapshot.client.approved_email_domains.push(
        'other.test',
        'notexample.test'
      );
      w.signIn({ email });
      await refused(503, 'unavailable');
      expect(w.events).toEqual(['approved', 'failed']);
      expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).toContain(
        'key_binding'
      );
    }
  );
  it('logs the correlation ID of a signed response and nothing else', async () => {
    expect((await w.decide(await w.browser())).status).toBe(200);
    const lines = vi.mocked(console.info).mock.calls;
    const signed = lines.find(([line]) => line === '[sso] signer signed');
    expect(signed).toHaveLength(2);
    // The Worker's own line carries the same ID.
    expect(lines).toContainEqual(['[sso-signer] signed', signed?.[1]]);
    expect(JSON.stringify(lines)).not.toMatch(/member@|Given|Family|abab/);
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

describe('limits', () => {
  /** Counts as the limiter does, within one minute. */
  const count = () => {
    const used = new Map<string, number>();
    mocks.limiter.mockImplementation(async (key, { maxRequests }) => {
      used.set(key, (used.get(key) ?? 0) + 1);
      return { allowed: (used.get(key) ?? 0) <= maxRequests };
    });
  };
  const signedOut = () =>
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const from = (address: string, path = 'sso') =>
    new NextRequest(
      `${base}/${path}${path === 'sso' ? `?${w.samlForm()}` : ''}`,
      { headers: { 'cf-connecting-ip': address } }
    );
  const startFrom = async (address: string) =>
    (await start(from(address), context)).status;
  const created = () =>
    mocks.rpc.mock.calls.filter(([name]) => name === 'sso_create_transaction')
      .length;
  beforeEach(() => {
    vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
    count();
  });

  it.each(['sso', 'metadata'])('cap one network at 20 for %s', async (path) => {
    signedOut();
    const call = async (address: string) =>
      (await (path === 'sso' ? start : metadata)(from(address, path), context))
        .status;
    const ok = path === 'sso' ? 303 : 200;
    // Two addresses of one IPv6 /64 are one network.
    for (let i = 0; i < 20; i++)
      expect(await call(`2001:db8::${i % 2 ? 'a' : 'b'}`)).toBe(ok);
    expect(await call('2001:db8::c')).toBe(503);
    expect(await call('2001:db8:0:1::a')).toBe(ok);
  });
  it('keep a client open while one outsider starts from five networks', async () => {
    signedOut();
    for (let i = 0; i < 100; i++) await startFrom(`192.0.2.${i % 5}`);
    let open = 0;
    for (let i = 0; i < 20; i++)
      if ((await startFrom(`198.51.100.${i}`)) === 303) open++;
    expect(open).toBeGreaterThanOrEqual(15);
  });
  it('cap the rows outsiders can write for a client', async () => {
    signedOut();
    const ceilings = new Set<string>();
    mocks.limiter.mockImplementation(async (key, { maxRequests }) => {
      if (maxRequests === 50) ceilings.add(key);
      return { allowed: true };
    });
    for (let i = 0; i < 60; i++) await startFrom(`192.0.2.${i}`);
    expect(ceilings.size).toBeGreaterThan(8);
    expect(ceilings.size).toBeLessThanOrEqual(16);
  });
  it('let a named person start when every shared ceiling is used up', async () => {
    mocks.limiter.mockImplementation(async (_key, { maxRequests }) => ({
      allowed: maxRequests !== 50,
    }));
    expect(await startFrom('192.0.2.1')).toBe(303);
    expect(created()).toBe(1);
    w.assigned = false;
    expect(await startFrom('192.0.2.1')).toBe(503);
    signedOut();
    expect(await startFrom('192.0.2.1')).toBe(503);
    expect(created()).toBe(1);
  });
  it('stop one named person at 10 starts', async () => {
    for (let i = 0; i < 10; i++)
      expect(await startFrom(`192.0.2.${i}`)).toBe(303);
    expect(await startFrom('192.0.2.10')).toBe(503);
  });
  it('count form posts per sign-in, not per client', async () => {
    const outsider = await w.browser();
    for (let i = 0; i < 20; i++)
      expect((await w.decide(outsider, 'neither')).status).toBe(403);
    expect((await w.decide(outsider, 'neither')).status).toBe(503);
    expect((await w.decide(await w.browser())).status).toBe(200);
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
  it('stops one person after five attempts, across sign-ins', async () => {
    w.signIn(unnamed);
    const used = new Map<string, number>();
    mocks.limiter.mockImplementation(async (key, { maxRequests }) => {
      used.set(key, (used.get(key) ?? 0) + 1);
      return { allowed: (used.get(key) ?? 0) <= maxRequests };
    });
    const first = await w.browser();
    for (let i = 0; i < 5; i++)
      expect((await submit(first, { csrf: 'x' })).status).toBe(403);
    expect((await submit(await w.browser())).status).toBe(503);
    expect(mocks.updateUserById).not.toHaveBeenCalled();
  });
  it.each([
    'an existing name',
    'another origin',
    'a wrong CSRF token',
    'a blank name',
    'an extra field',
    'an unnamed person',
    'an unapproved address',
    'a session without MFA',
    'a missing cookie',
  ])('stores nothing with %s', async (kind) => {
    w.signIn(unnamed);
    const b = await w.browser();
    if (kind === 'an existing name') w.signIn({});
    if (kind === 'an unnamed person') w.assigned = false;
    if (kind === 'an unapproved address') w.emailApproved = false;
    if (kind === 'a session without MFA') await w.withoutMfa();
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
