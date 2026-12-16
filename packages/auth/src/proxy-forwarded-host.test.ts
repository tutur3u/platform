import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Runs every app's real proxy with a forged `X-Forwarded-Host`. App subdomains
 * reach their Worker with that header unchecked, so no response header may
 * carry it. New apps are picked up from the `apps` directory.
 */

type LocaleRouting = {
  alternateLinks?: boolean;
  localePrefix?: string | { mode?: string };
};

type RecordedRouting = LocaleRouting & { app: string };

const state = vi.hoisted(() => {
  // Calendar and Mail read their deployment profile while they load.
  vi.stubEnv('CALENDAR_DEPLOYMENT_PROFILE', 'production');
  vi.stubEnv('MAIL_DEPLOYMENT_PROFILE', 'production');
  return { app: '', routings: [] as RecordedRouting[], signedIn: false };
});

// Records how each app configures next-intl, then runs the real middleware.
vi.mock('next-intl/middleware', async (importOriginal) => {
  const actual = await importOriginal<{
    default: (routing: LocaleRouting) => unknown;
  }>();
  return {
    default: (routing: LocaleRouting) => {
      state.routings.push({ ...routing, app: state.app });
      return actual.default(routing);
    },
  };
});

// A signed-in request passes the auth step, which is where apps without public
// pages reach the locale middleware.
vi.mock('./proxy/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./proxy/index')>();
  return {
    ...actual,
    createCentralizedAuthProxy: (
      ...args: Parameters<typeof actual.createCentralizedAuthProxy>
    ) => {
      const authorize = actual.createCentralizedAuthProxy(...args);
      return (...request: Parameters<typeof authorize>) =>
        state.signedIn
          ? Promise.resolve(NextResponse.next())
          : authorize(...request);
    },
  };
});

const appsRoot = join(__dirname, '../../../apps');
const FORGED_HOST = 'forged.invalid';
const PATHS = ['/', '/login', '/vi/login', '/verify-token', '/vi'];

type Proxy = (
  request: NextRequest,
  event: { waitUntil(promise: Promise<unknown>): void }
) => Promise<Response> | Response;

// Next.js request entry points; `middleware.ts` is the older name.
const ENTRY_FILES = [
  'src/proxy.ts',
  'src/middleware.ts',
  'proxy.ts',
  'middleware.ts',
];

const apps = readdirSync(appsRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap(({ name }) =>
    ENTRY_FILES.map((entry) => ({
      app: name,
      file: join(appsRoot, name, entry),
    }))
  )
  .filter(({ file }) => existsSync(file))
  .map(({ app, file }) => ({
    app,
    file,
    localized: [file, join(appsRoot, app, 'src/lib/locale-proxy.ts')].some(
      (source) =>
        existsSync(source) &&
        readFileSync(source, 'utf8').includes('next-intl/middleware')
    ),
  }));

async function headersFor(app: string, file: string) {
  const entry = (await import(/* @vite-ignore */ file)) as Record<
    string,
    Proxy
  >;
  const proxy = entry.proxy ?? entry.middleware ?? entry.default;
  if (!proxy) throw new Error(`${file} exports no proxy`);
  const entries: [string, string][] = [];
  for (const path of PATHS) {
    const host = `${app}.tuturuuu.com`;
    const response = await proxy(
      new NextRequest(`https://${host}${path}`, {
        headers: {
          'accept-language': 'en',
          host,
          'x-forwarded-host': FORGED_HOST,
          'x-forwarded-proto': 'http',
        },
      }),
      { waitUntil() {} }
    );
    entries.push(...response.headers);
  }
  return entries;
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no network')));
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  ['signed out', false],
  ['signed in', true],
])('app proxies under a forged X-Forwarded-Host, %s', (_label, signedIn) => {
  beforeEach(() => {
    state.signedIn = signedIn;
  });

  it.each(apps)(
    '$app keeps it out of every response header',
    async ({ app, file, localized }) => {
      state.app = app;
      const headers = await headersFor(app, file);

      // `x-middleware-request-*` hands the request's own headers to the page.
      const sent = headers.filter(
        ([name]) => !name.startsWith('x-middleware-request-')
      );
      expect(sent.filter(([, value]) => value.includes(FORGED_HOST))).toEqual(
        []
      );

      // Catches a leaking setting on paths this test does not reach. next-intl
      // sends no language links when the URL never carries the language.
      const routings = state.routings.filter((routing) => routing.app === app);
      expect(
        routings.filter(
          ({ alternateLinks, localePrefix }) =>
            alternateLinks !== false &&
            localePrefix !== 'never' &&
            (localePrefix as { mode?: string })?.mode !== 'never'
        )
      ).toEqual([]);

      if (signedIn && localized) {
        expect(routings).not.toEqual([]);
        expect(headers.map(([name]) => name)).toContain(
          'x-middleware-request-x-next-intl-locale'
        );
      }
    },
    30_000
  );
});

it('covers the apps that run next-intl', () => {
  expect(apps.filter(({ localized }) => localized).length).toBeGreaterThan(30);
});
