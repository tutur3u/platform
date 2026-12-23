// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  LOCAL_E2E_SUPABASE_SECRET_KEY,
} from '../../web/e2e/helpers/environment';
import {
  assertNoLocalEnvFiles,
  createEgress,
  e2eBindings,
  e2eBuildEnv,
  e2eWorkerOptions,
} from '../cloudflare/e2e-serve.mjs';

const localEnv = {
  INTERNAL_WEB_API_ORIGIN: 'http://127.0.0.1:7803',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:8001',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY: LOCAL_E2E_SUPABASE_SECRET_KEY,
  TUTURUUU_APP_COORDINATION_SECRET: 'ab'.repeat(32),
};

describe('Lettin E2E bindings', () => {
  it('binds the local Web, Supabase and Lettin origins', () => {
    expect(e2eBindings(localEnv)).toMatchObject({
      INTERNAL_WEB_API_ORIGIN: 'http://127.0.0.1:7803',
      NEXT_PUBLIC_APP_URL: 'http://localhost:7833',
      SUPABASE_SERVER_URL: 'http://127.0.0.1:8001',
    });
  });

  it('refuses the production profile', () => {
    expect(() =>
      e2eBindings({ ...localEnv, VITE_LETTIN_NATIVE_PROFILE: 'production' })
    ).toThrow(/production/u);
  });

  it.each([
    ['INTERNAL_WEB_API_ORIGIN', undefined],
    ['INTERNAL_WEB_API_ORIGIN', 'https://tuturuuu.com'],
    ['INTERNAL_WEB_API_ORIGIN', 'http://127.0.0.1:7803@example.com'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co'],
    ['SUPABASE_SERVER_URL', 'http://10.0.0.5:8001'],
    ['SUPABASE_SECRET_KEY', undefined],
    ['SUPABASE_SECRET_KEY', LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY],
    ['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_other'],
    ['TUTURUUU_APP_COORDINATION_SECRET', undefined],
    ['TUTURUUU_APP_COORDINATION_SECRET', 'some-other-value'],
  ])('refuses %s=%s', (name, value) => {
    expect(() => e2eBindings({ ...localEnv, [name]: value })).toThrow(
      new RegExp(name, 'u')
    );
  });

  it('never prints a refused key', () => {
    expect(() =>
      e2eBindings({ ...localEnv, SUPABASE_SECRET_KEY: 'refused-value' })
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('refused-value'),
      })
    );
  });
});

it('builds the staging loopback profile from local values only', () => {
  const env = {
    ...localEnv,
    PATH: '/usr/bin',
    HOME: '/home/runner',
    CI: 'true',
    GITHUB_TOKEN: 'runner-value',
    NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
  };
  expect(e2eBuildEnv(env, e2eBindings(env))).toEqual({
    PATH: '/usr/bin',
    HOME: '/home/runner',
    VITE_LETTIN_NATIVE_PROFILE: 'staging',
    VITE_LETTIN_E2E_LOOPBACK: '1',
    NEXT_PUBLIC_APP_URL: 'http://localhost:7833',
    NEXT_PUBLIC_LETTIN_APP_URL: 'http://localhost:7833',
    NEXT_PUBLIC_WEB_APP_URL: 'http://127.0.0.1:7803',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:8001',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  });
});

describe('Lettin E2E egress', () => {
  it.each([
    'https://tuturuuu.com/api/v1/workspaces',
    'https://127.0.0.1:7803/api',
    'http://127.0.0.1:9999/',
    'http://10.0.0.5:8001/rest/v1/',
  ])('refuses %s', async (url) => {
    const fetchImpl = vi.fn();
    const response = await createEgress(
      e2eBindings(localEnv),
      fetchImpl
    )(new Request(url));
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards to local Web without following redirects', async () => {
    const fetchImpl = vi.fn(async () => new Response('ok'));
    const url = 'http://127.0.0.1:7803/api/v1/users/me/profile';
    await createEgress(
      e2eBindings(localEnv),
      fetchImpl
    )(new Request(url, { method: 'PATCH', body: '{}' }));
    const [target, init] = fetchImpl.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(target.href).toBe(url);
    expect(init).toMatchObject({ method: 'PATCH', redirect: 'manual' });
  });
});

it('listens on 127.0.0.1:7833 with no remote bindings or provider auth', async () => {
  const options = e2eWorkerOptions({
    configPath: '/scratch/dist/server/config.json',
    bindings: e2eBindings(localEnv),
    envFile: '/scratch/empty.env',
    registry: '/scratch/registry',
    persist: '/app/.void',
  });
  expect(options.envFiles).toEqual(['/scratch/empty.env']);
  expect(options.dev).toMatchObject({
    remote: false,
    persist: '/app/.void',
    registry: '/scratch/registry',
    server: { hostname: '127.0.0.1', port: 7833 },
  });
  expect(() => options.dev.auth()).toThrow(/forbidden/u);
  const response = await options.dev.outboundService(
    new Request('https://tuturuuu.com/')
  );
  expect(response.status).toBe(403);
});

it('refuses a directory holding local env files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lettin-e2e-test-'));
  try {
    await writeFile(join(directory, '.dev.vars.example'), '');
    await expect(assertNoLocalEnvFiles(directory)).resolves.toBeUndefined();
    for (const name of ['.dev.vars', '.env', '.env.local']) {
      await writeFile(join(directory, name), '');
      await expect(assertNoLocalEnvFiles(directory)).rejects.toThrow(
        /local env files/u
      );
      await rm(join(directory, name));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
