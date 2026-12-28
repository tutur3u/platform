import { createHash, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium, type Page } from '@playwright/test';
import { origin, sibling, startFixture } from './server.ts';

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Fixture assertion failed');
}

function login(lang = 'en') {
  const url = new URL('/worlds/login', origin);
  url.searchParams.set('nextUrl', '/worlds/explore?booth=5&lang=' + lang);
  return url.href;
}

async function status(page: Page, expected: number) {
  const answer = await page.evaluate(async () => {
    const response = await fetch('/worlds/api/session', { cache: 'no-store' });
    return {
      status: response.status,
      account: response.ok ? await response.json() : null,
    };
  });
  check(answer.status === expected);
  if (expected === 200)
    check(
      typeof answer.account?.binding === 'string' &&
        answer.account.binding.length === 43
    );
  return answer.account?.binding as string;
}

async function expectRefusal(page: Page, selector: string) {
  const [result] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/auth/cross-app-return'
    ),
    page.locator(selector).click(),
  ]);
  check(result.status() === 401);
}

async function post(page: Page, path: string, expected = 204) {
  check(
    (await page.evaluate(
      async (target) => (await fetch(target, { method: 'POST' })).status,
      path
    )) === expected
  );
}

async function socket(page: Page, binding: string, expected: boolean) {
  const result = await page.evaluate(
    (value) =>
      new Promise<string>((resolve) => {
        const channel = new WebSocket('wss://tuturuuu.com/worlds/api/room', [
          'worlds-v1',
          value,
        ]);
        const deadline = AbortSignal.timeout(5000);
        const onTimeout = () => {
          resolve('timeout');
          channel.close();
        };
        deadline.addEventListener('abort', onTimeout, { once: true });
        channel.onmessage = (event) => {
          deadline.removeEventListener('abort', onTimeout);
          resolve(
            channel.protocol === 'worlds-v1' ? event.data : 'wrong protocol'
          );
          channel.close();
        };
        channel.onerror = () => {
          deadline.removeEventListener('abort', onTimeout);
          resolve('rejected');
        };
      }),
    binding
  );
  check(result === (expected ? 'admitted' : 'rejected'));
}

// Emit only fixed stage names. Callback URLs and browser errors stay private.
let stage = 'isolation';

async function run() {
  const fixture = await startFixture();
  const { stats, identity } = fixture;
  async function denied(page: Page, binding: string, expected = 401) {
    const before = stats.calls;
    const index = stats.refusals.length;
    const scenario = stage;
    await socket(page, binding, false);
    stage = scenario + '-room';
    check(stats.calls === before);
    stage = scenario + '-count';
    check(stats.refusals.length === index + 1);
    stage = scenario + '-origin';
    check(stats.refusals[index]?.fromSibling === (expected === 403));
    stage = scenario + '-response';
    check(stats.refusals[index]?.status === expected);
    stage = scenario;
  }
  try {
    const key = new X509Certificate(
      readFileSync(fixture.cert)
    ).publicKey.export({ type: 'spki', format: 'der' });
    const pin = createHash('sha256').update(key).digest('base64');
    stage = 'browser';
    const browser = await chromium.launch({
      args: [
        '--no-proxy-server',
        '--host-resolver-rules=MAP tuturuuu.com 127.0.0.1, MAP outside.tuturuuu.com 127.0.0.1, MAP * ~NOTFOUND',
        '--ignore-certificate-errors-spki-list=' + pin,
      ],
    });
    try {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      context.setDefaultTimeout(8000);
      await context.route('**/*', (route) => {
        if (new URL(route.request().url()).origin === origin)
          return route.continue();
        stats.faults++;
        return route.abort();
      });
      stage = 'origin';
      const page = await context.newPage();
      const stamp = await page.goto(origin + '/worlds/api/build-info');
      const address = await stamp?.serverAddr();
      check(
        stamp?.ok() &&
          address?.ipAddress === '127.0.0.1' &&
          address.port === 443
      );
      check((await stamp.json()).commit === fixture.commit);
      const other = await context.newPage();
      await other.goto(origin + '/worlds/explore');
      await status(other, 401);

      stage = 'restart';
      for (const lang of ['vi', 'en']) {
        await page.goto(login(lang));
        await page.locator('#restart').click();
        await page.waitForURL('**/worlds/verify-token?**');
        check((await page.locator('html').getAttribute('lang')) === lang);
        check(
          (await page.getByRole('button').count()) === 1 && stats.redeems === 0
        );
        await page.getByRole('button').click();
        await expectRefusal(page, '#cancel');
        check(
          (await page.locator('form').count()) === 0 && stats.redeems === 0
        );
      }

      stage = 'password';
      await page.goto(login('vi'));
      await page.locator('[name=password]').fill(identity.password);
      await page.locator('[name=otp]').fill('invalid');
      await expectRefusal(page, '#password');
      await status(other, 401);
      check(stats.redeems === 0);
      await page.goto(login('vi'));
      await page.locator('[name=password]').fill(identity.password);
      await page.locator('[name=otp]').fill(identity.otp());
      await page.locator('#password').click();
      await page.waitForURL('**/worlds/explore?**');
      const destination = new URL(page.url());
      check(
        destination.searchParams.get('booth') === '5' &&
          destination.searchParams.get('lang') === 'vi'
      );
      check(
        !destination.searchParams.has('state') &&
          !destination.searchParams.has('token')
      );
      stage = 'join';
      const first = await status(page, 200);
      await socket(page, first, true);
      await socket(page, first, true);
      stage = 'visitor';
      const visitor = await browser.newContext({ serviceWorkers: 'block' });
      const anonymous = await visitor.newPage();
      await anonymous.goto(origin + '/worlds/explore');
      check((await visitor.cookies()).length === 0);
      stage = 'anonymous';
      await denied(anonymous, first);
      await visitor.close();

      // A same-site sibling keeps the session cookie but changes Origin.
      stage = 'sibling';
      const foreign = await context.newPage();
      // Both documents must have real loopback peers so a browser-level
      // network refusal cannot stand in for the Worker's origin check.
      await foreign.route(sibling + '/', (route) => {
        if (
          route.request().isNavigationRequest() &&
          route.request().method() === 'GET'
        )
          return route.continue();
        stats.faults++;
        return route.abort();
      });
      const document = await foreign.goto(sibling + '/');
      const peer = await document?.serverAddr();
      check(
        document?.ok() &&
          foreign.url() === sibling + '/' &&
          peer?.ipAddress === '127.0.0.1' &&
          peer.port === 443
      );
      stage = 'foreign';
      await denied(foreign, first, 403);
      await foreign.close();

      stage = 'switch';
      await post(other, '/fixture/switch');
      await status(page, 401);
      await denied(page, first);
      await other.goto(login());
      fixture.expectActor('b');
      const second = await status(page, 200);
      check(second !== first);
      await denied(page, first);
      await socket(page, second, true);
      await post(other, '/fixture/logout');
      await status(page, 401);
      await denied(page, second);

      await page.goto(login());
      stage = 'consent';
      await page.locator('#oauth').click();
      await page.waitForURL('**/worlds/explore?**');
      fixture.expectActor('a');
      const oauth = await status(page, 200);
      await socket(page, oauth, true);
      await post(other, '/worlds/logout', 200);
      await status(page, 401);
      await denied(page, oauth);
      await page.goto(login());
      const renewed = await status(page, 200);
      await socket(page, renewed, true);

      stage = 'expiry';
      fixture.advanceHour();
      await status(page, 401);
      await denied(page, renewed);
      await page.goto(login());
      const fresh = await status(page, 200);
      check(fresh !== renewed);
      await socket(page, fresh, true);
      stage = 'logout-all';
      await post(other, '/fixture/all');
      await status(page, 401);
      await denied(page, fresh);
      check(
        stats.rooms === 6 &&
          stats.calls === 6 &&
          stats.refusals.length === 8 &&
          stats.faults === 0 &&
          Number(stats.redeems) === 5
      );
      await context.close();
    } finally {
      await browser.close();
    }
  } finally {
    await fixture.stop();
  }
}

// Playwright errors may contain callback URLs. Keep them out of CI logs.
run().catch(() => {
  console.log('Fixture failed at ' + stage);
  process.exitCode = 1;
});
