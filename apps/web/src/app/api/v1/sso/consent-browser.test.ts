// @vitest-environment node
vi.mock('server-only', () => ({}));

import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { type Browser, chromium, type Page } from 'playwright';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { finalHeadersOf } from '@/test/config-headers';
import { createWebNextConfig } from '../../../../../next-config.web';
import ConsentPage from '../../../[locale]/(auth)/sso/consent/page';
import { GET as start } from './saml/[clientId]/sso/route';
import {
  actorId,
  base,
  context,
  origin,
  type SsoWorld,
  ssoWorld,
} from './sso-world.fixture';
import { POST as decision } from './transactions/[transactionId]/decision/route';
import { POST as supplyName } from './transactions/[transactionId]/name/route';

/**
 * The consent forms in a real browser, with the headers the Web config sends.
 * A test that sets `Origin` by hand cannot see what a browser would send. It
 * uses Playwright's Chromium or an installed Chrome and skips without one;
 * `SSO_BROWSER_TEST_REQUIRED=true` makes a missing browser a failure.
 */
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

interface Received {
  url: URL;
  method: string;
  headers: IncomingHttpHeaders;
  body: string;
  status: number;
}
const webOrigin = new URL(origin).origin;
let w: SsoWorld;
let spOrigin: string;
let server: Server;
let browser: Browser | null = null;
let page: Page;
let received: Received[] = [];
/** Replaces the consent page's referrer policy, to show what it is for. */
let referrerPolicy: string | null = null;
let failure: unknown;

async function route(url: URL, method: string, headers: Headers, body: Buffer) {
  if (url.origin === spOrigin) return new Response('received');
  const request = new NextRequest(url, {
    method,
    headers,
    ...(method === 'POST' ? { body: new Uint8Array(body) } : {}),
  });
  if (url.href.startsWith(`${base}/sso?`)) return start(request, context);
  const form = /^\/api\/v1\/sso\/transactions\/([^/]+)\/(decision|name)$/.exec(
    url.pathname
  );
  if (form?.[1] && method === 'POST')
    return (form[2] === 'name' ? supplyName : decision)(request, {
      params: Promise.resolve({ transactionId: form[1] }),
    });
  if (url.pathname !== '/en/sso/consent')
    return new Response(null, { status: 404 });
  mocks.cookies.mockResolvedValue(request.cookies);
  mocks.headers.mockResolvedValue(headers);
  const markup = renderToStaticMarkup(
    await ConsentPage({
      params: Promise.resolve({ locale: 'en' }),
      searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
    })
  );
  return new Response(`<!doctype html><html><body>${markup}</body></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
async function serve(incoming: IncomingMessage, outgoing: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const url = new URL(incoming.url ?? '/', `https://${incoming.headers.host}`);
  const method = incoming.method ?? 'GET';
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers))
    if (typeof value === 'string') headers.set(name, value);
  const response = await route(url, method, headers, body);
  received.push({
    url,
    method,
    headers: incoming.headers,
    body: body.toString(),
    status: response.status,
  });
  outgoing.statusCode = response.status;
  for (const [name, value] of response.headers)
    if (name !== 'set-cookie') outgoing.setHeader(name, value);
  outgoing.setHeader('set-cookie', response.headers.getSetCookie());
  if (url.origin === webOrigin) {
    const config = createWebNextConfig({ publicSeoPaths: [] });
    for (const [name, value] of await finalHeadersOf(config, url.pathname))
      outgoing.setHeader(name, value);
    if (referrerPolicy && url.pathname === '/en/sso/consent')
      outgoing.setHeader('referrer-policy', referrerPolicy);
  }
  outgoing.end(Buffer.from(await response.arrayBuffer()));
}
async function launch(port: number) {
  const args = [
    `--host-resolver-rules=MAP * 127.0.0.1:${port}`,
    '--no-proxy-server',
  ];
  for (const channel of [undefined, 'chrome']) {
    try {
      return await chromium.launch({ args, ...(channel ? { channel } : {}) });
    } catch (error) {
      failure = error;
    }
  }
  return null;
}

beforeAll(async () => {
  w = await ssoWorld(mocks);
  spOrigin = new URL(w.f.profile.acsUrl).origin;
  server = createServer(
    { key: w.f.privateKey, cert: w.f.certificate },
    (incoming, outgoing) =>
      void serve(incoming, outgoing).catch((error) => {
        failure = error;
        outgoing.destroy();
      })
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await launch((server.address() as AddressInfo).port);
  if (!browser && process.env.SSO_BROWSER_TEST_REQUIRED === 'true')
    throw new Error('no browser to test with', { cause: failure });
}, 60_000);
afterAll(async () => {
  server.close();
  server.closeAllConnections();
  // Installed Chrome can take very long to quit; it ends with this worker.
  const waited = new Promise((resolve) => setTimeout(resolve, 5000));
  await Promise.race([browser?.close(), waited]);
});
beforeEach(async ({ skip }) => {
  if (!browser) return skip('no Chrome or Chromium is installed');
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  w.reset();
  received = [];
  referrerPolicy = null;
  failure = undefined;
  page = await browser.newPage({ ignoreHTTPSErrors: true });
}, 30_000);
afterEach(async () => {
  if (!browser) return;
  await page.context().close();
  expect(failure).toBeUndefined();
}, 30_000);

const posts = (suffix: string) =>
  received.filter(
    ({ method, url }) => method === 'POST' && url.pathname.endsWith(suffix)
  );
/** Follows the service provider's link to the consent page. */
async function arrive() {
  await page.goto(`${base}/sso?${w.samlForm()}`);
  expect(new URL(page.url()).pathname).toBe('/en/sso/consent');
  const handle = new URL(page.url()).searchParams.get('transaction');
  if (!handle) throw new Error('no handle');
  return handle;
}

describe('the consent page in a browser', () => {
  it('approves, and sends no referrer to the service provider', async () => {
    const handle = await arrive();
    await page.evaluate(
      (url) => fetch(url, { mode: 'no-cors' }),
      `${spOrigin}/probe`
    );
    await page.click('button[value="approve"]');
    await page.waitForURL(w.f.profile.acsUrl);
    expect(posts('/decision').map(({ status }) => status)).toEqual([200]);
    expect(posts('/decision')[0]?.headers.origin).toBe(webOrigin);
    expect(w.events).toEqual(['approved', 'signed']);
    // Some browsers ask the page they arrive at for its icon as well.
    const elsewhere = received.filter(
      ({ url }) => url.origin === spOrigin && url.pathname !== '/favicon.ico'
    );
    expect(elsewhere.map(({ url }) => url.pathname)).toEqual([
      '/probe',
      new URL(w.f.profile.acsUrl).pathname,
    ]);
    expect(new URLSearchParams(elsewhere[1]?.body).has('SAMLResponse')).toBe(
      true
    );
    for (const { headers, body } of elsewhere) {
      expect(headers.referer).toBeUndefined();
      expect(JSON.stringify([headers, body])).not.toContain(handle);
    }
  });
  it('goes on from the button with an approval from this session', async () => {
    await arrive();
    await page.click('button[value="approve"]');
    await page.waitForURL(w.f.profile.acsUrl);
    w.consumed = false;
    w.events = [];
    await arrive();
    expect(await page.locator('button[value="approve"]').count()).toBe(0);
    // Scripts are on, and still nothing is sent before the click.
    await page.waitForLoadState('networkidle');
    expect(posts('/decision')).toHaveLength(1);
    expect(w.events).toEqual([]);
    await page.click('button[value="continue"]');
    await page.waitForURL(w.f.profile.acsUrl);
    expect(posts('/decision').map(({ status }) => status)).toEqual([200, 200]);
    expect(posts('/decision')[1]?.headers.origin).toBe(webOrigin);
    expect(w.events).toEqual(['remembered', 'signed']);
  });
  it('denies', async () => {
    await arrive();
    await page.click('button[value="deny"]');
    await page.waitForURL(`${webOrigin}/en/sso/consent?denied=1`);
    expect(posts('/decision').map(({ status }) => status)).toEqual([303]);
    expect(w.events).toEqual(['denied']);
  });
  it('stores a missing name and then approves', async () => {
    w.signIn({ user_metadata: {} });
    await arrive();
    await page.fill('[name="given_name"]', 'Given');
    await page.fill('[name="family_name"]', 'Family');
    await page.click('button[type="submit"]');
    await page.waitForSelector('button[value="approve"]');
    expect(posts('/name').map(({ status }) => status)).toEqual([303]);
    expect(posts('/name')[0]?.headers.origin).toBe(webOrigin);
    expect(mocks.updateUserById).toHaveBeenCalledExactlyOnceWith(actorId, {
      user_metadata: { given_name: 'Given', family_name: 'Family' },
    });
    await page.click('button[value="approve"]');
    await page.waitForURL(w.f.profile.acsUrl);
    expect(w.events).toEqual(['approved', 'signed']);
  });
  it('refuses the null origin a stricter referrer policy causes', async () => {
    referrerPolicy = 'no-referrer';
    await arrive();
    await page.click('button[value="approve"]');
    await page.waitForURL('**/decision');
    expect(posts('/decision')[0]?.headers.origin).toBe('null');
    expect(posts('/decision').map(({ status }) => status)).toEqual([403]);
    expect(w.events).toEqual([]);
  });
});
