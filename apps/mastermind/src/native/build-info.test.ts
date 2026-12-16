import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../../cloudflare/worker';
import type { MastermindEnvironment } from './auth';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response('rendered') },
}));

const commit = 'b43ac548607fb1ef0997a28443297c3095c615d6';
// No owner, signer or secret: build-info must answer before any of them.
const emptyEnv = {} as MastermindEnvironment;
const outbound = vi.fn<typeof fetch>();
const call = (url: string, init?: RequestInit) =>
  worker.fetch(new Request(url, init), emptyEnv);
const urls = ['https://mastermind.tuturuuu.com/api/build-info'];
const expectHardened = (response: Response) => {
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(response.headers.get('Strict-Transport-Security')).toContain(
    'max-age='
  );
  expect(response.headers.get('Content-Security-Policy')).toBeTruthy();
  expect(response.headers.get('Access-Control-Allow-Origin')).toBeNull();
};

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('PLATFORM_BUILD_COMMIT_HASH', commit);
  vi.stubEnv('PLATFORM_BUILD_COMMIT_SHORT_HASH', commit.slice(0, 7));
  vi.stubEnv('PLATFORM_BUILD_BUILT_AT', '2026-12-16T04:40:00.000Z');
  vi.stubEnv('PLATFORM_BUILD_COMMIT_MESSAGE', 'private release note');
  vi.stubEnv('PLATFORM_BUILD_DEPLOYMENT_URL', 'https://internal.invalid');
  outbound.mockReset();
  vi.stubGlobal('fetch', outbound);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('build-info answers with the app name, commit and build time only', async () => {
  for (const url of urls) {
    const response = await call(url, {
      headers: {
        Authorization: 'Bearer stolen',
        Cookie: 'sb-access-token=x; mastermind_session=y',
        'Cf-Access-Jwt-Assertion': 'forged',
      },
    });
    expect(response.status).toBe(200);
    expectHardened(response);
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(await response.json()).toEqual({
      appName: 'mastermind',
      commitHash: commit,
      builtAt: '2026-12-16T04:40:00.000Z',
    });
  }
  expect(outbound).not.toHaveBeenCalled();
});

test('build-info HEAD has no body and other methods are refused', async () => {
  for (const url of urls) {
    const head = await call(url, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expectHardened(head);
    expect(await head.text()).toBe('');
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
      const refused = await call(url, { method });
      expect(refused.status).toBe(405);
      expectHardened(refused);
      expect(refused.headers.get('Allow')).toBe('GET, HEAD');
      expect(await refused.text()).toBe('');
    }
  }
  expect(outbound).not.toHaveBeenCalled();
});

test('every build-info subpath or query is a 404 that never reaches the app', async () => {
  for (const path of [
    '/api/build-info/',
    '/api/build-info/x',
    '/api/build-info/x/y',
    '/api/build-info//x',
    '/api/build-info?',
    '/api/build-info?x',
    '/api/build-info?redirect=/fleet-access',
  ]) {
    const response = await call(`https://mastermind.tuturuuu.com${path}`, {
      headers: { Cookie: 'mastermind_session=y' },
    });
    expect(response.status).toBe(404);
    expectHardened(response);
  }
  expect(outbound).not.toHaveBeenCalled();
});

test('dot-segment probes resolve away from build-info and stay gated', async () => {
  for (const path of [
    '/api/build-info/../fleet-access',
    '/api/build-info/%2e%2e/fleet-access',
  ]) {
    const response = await call(`https://mastermind.tuturuuu.com${path}`);
    expect(response.status).toBe(503);
  }
});

test('paths outside build-info still meet the owner checks', async () => {
  for (const path of [
    '/api/build-infox',
    '/api/build-info2',
    '/api/build-info.json',
    '/api/build-info%2Fx',
    '/API/build-info',
    '//api/build-info',
    '/mastermind/api/build-info',
    '/',
    '/fleet-access',
  ]) {
    const response = await call(`https://mastermind.tuturuuu.com${path}`);
    // With no owner configuration the Worker refuses everything else.
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('Service unavailable');
  }
});

test('build-info answers only on the dedicated HTTPS host', async () => {
  for (const url of [
    'http://mastermind.tuturuuu.com/api/build-info',
    'https://tuturuuu.com/api/build-info',
    'https://mastermind.account.workers.dev/api/build-info',
    'https://preview.mastermind.example.invalid/api/build-info/x',
  ]) {
    const response = await call(url);
    expect(response.status).toBe(503);
  }
  expect(outbound).not.toHaveBeenCalled();
});
