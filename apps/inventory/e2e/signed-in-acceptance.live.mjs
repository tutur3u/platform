// Signed-in acceptance for a deployed Inventory Worker. Nothing here starts a
// server or provisions anything; it reads the deployment named below.
//
//   INVENTORY_LIVE_BASE_URL   https://tuturuuu.com/inventory, or the subdomain
//   INVENTORY_LIVE_STATE      Playwright storage state from
//                             `ttr qa session --product tuturuuu --role member --out <file>`
//   INVENTORY_LIVE_WORKSPACE  optional workspace id the QA account belongs to
//   INVENTORY_LIVE_VERSION    optional staged version id; sent as the
//                             Cloudflare-Workers-Version-Overrides header so
//                             a 0% version is exercised before promotion
//
// Run: node --test apps/inventory/e2e/signed-in-acceptance.live.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

const BASE = process.env.INVENTORY_LIVE_BASE_URL?.replace(/\/+$/u, '');
const STATE = process.env.INVENTORY_LIVE_STATE;
const WORKSPACE = process.env.INVENTORY_LIVE_WORKSPACE;
const VERSION = process.env.INVENTORY_LIVE_VERSION;
const WORKER = 'tuturuuu-inventory';
const SESSION_COOKIE = /^(?:__(?:Secure|Host)-)?(?:sb-|tuturuuu_|ttr_session)/u;

const skip = !BASE || !STATE;
const base = skip ? null : new URL(`${BASE}/`);
const mount = base?.pathname.replace(/\/$/u, '') ?? '';
const headers = VERSION
  ? { 'Cloudflare-Workers-Version-Overrides': `${WORKER}="${VERSION}"` }
  : {};

function at(path) {
  return new URL(`${mount}${path}`, base);
}

async function raw(path, init = {}) {
  return fetch(at(path), {
    redirect: 'manual',
    ...init,
    headers: { ...headers, ...init.headers },
  });
}

function setCookieNames(response) {
  return response.headers
    .getSetCookie()
    .map((value) => value.slice(0, value.indexOf('=')).trim());
}

test(
  'deployed Inventory accepts the central session on both locales',
  { skip: skip && 'needs INVENTORY_LIVE_BASE_URL and INVENTORY_LIVE_STATE' },
  async (t) => {
    await t.test('machine paths answer from the native Worker', async () => {
      const response = await raw('/api/build-info');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-tuturuuu-runtime'), 'native');
      assert.equal((await response.json()).appName, 'inventory');
    });

    await t.test(
      'signed out, a deep link keeps duplicate query keys through login',
      async () => {
        // Follow the app's own hops (its login page) until the central login.
        let url = at('/catalog?tag=a&tag=b');
        let location = url;
        for (let hop = 0; hop < 4 && location.origin === base.origin; hop++) {
          const response = await fetch(url, { redirect: 'manual', headers });
          assert.ok(response.status >= 300 && response.status < 400, url.href);
          assert.equal(response.headers.get('x-tuturuuu-runtime'), 'native');
          for (const name of setCookieNames(response))
            assert.doesNotMatch(name, SESSION_COOKIE, `signed-out ${name}`);
          location = new URL(response.headers.get('location') ?? '', url);
          url = location;
        }
        assert.equal(location.origin, 'https://tuturuuu.com');
        assert.equal(location.pathname, '/login');
        const callback = new URL(location.searchParams.get('returnUrl') ?? '');
        assert.equal(callback.origin, base.origin);
        assert.equal(callback.pathname, `${mount}/verify-token`);
        const next = callback.searchParams.get('nextUrl') ?? '';
        assert.match(next, /tag=a&tag=b/u);
      }
    );

    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext({
      storageState: STATE,
      extraHTTPHeaders: headers,
    });
    const errors = [];
    const writes = [];
    context.on('page', (page) => {
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error' && /hydrat/iu.test(message.text()))
          errors.push(message.text());
      });
      page.on('response', async (response) => {
        const url = new URL(response.url());
        if (url.origin !== base.origin) return;
        for (const header of await response.headersArray()) {
          if (header.name.toLowerCase() !== 'set-cookie') continue;
          const name = header.value.slice(0, header.value.indexOf('=')).trim();
          if (mount && url.pathname.startsWith(`${mount}/`)) {
            writes.push({ url: url.pathname, name, value: header.value });
          }
        }
      });
    });

    for (const locale of ['en', 'vi']) {
      await t.test(`signed in, ${locale} renders and hydrates`, async () => {
        const page = await context.newPage();
        const target = WORKSPACE ? `/${locale}/${WORKSPACE}` : `/${locale}`;
        const response = await page.goto(at(target).href, {
          waitUntil: 'networkidle',
        });
        assert.ok(response, 'no navigation response');
        const landed = new URL(page.url());
        assert.equal(landed.origin, base.origin, `left the app: ${landed}`);
        assert.ok(
          landed.pathname === mount || landed.pathname.startsWith(`${mount}/`),
          `outside the mount: ${landed.pathname}`
        );
        assert.doesNotMatch(landed.pathname, /\/login$/u, 'session refused');
        assert.equal(
          await page.evaluate(() => document.documentElement.lang),
          locale
        );
        const asset = await page.evaluate(
          () =>
            document.querySelector('script[src*="/assets/"]')?.src ??
            document.querySelector('link[rel="stylesheet"]')?.href ??
            null
        );
        assert.ok(asset, 'no emitted asset on the page');
        const assetResponse = await fetch(asset, { headers });
        assert.equal(assetResponse.status, 200, asset);
        assert.equal(
          assetResponse.headers.get('x-tuturuuu-runtime'),
          'native',
          asset
        );
        await page.close();
      });
    }

    await t.test('no hydration or page errors', () => {
      assert.deepEqual(errors, []);
    });

    await t.test('the mount never writes a session cookie', () => {
      for (const write of writes) {
        assert.doesNotMatch(write.name, SESSION_COOKIE, write.url);
        assert.doesNotMatch(write.value, /;\s*domain=/iu, write.url);
        assert.match(
          write.value,
          new RegExp(`;\\s*path=${mount}(?:;|$)`, 'iu')
        );
      }
    });
  }
);
