// @vitest-environment node

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Standard public local Supabase CLI demo keys (identical to apps/web/e2e/helpers/environment.ts).
const LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const LOCAL_E2E_SUPABASE_SECRET_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
import {
  allowedEgressOrigins,
  assertNoLocalEnvFiles,
  createAllowedEgress,
  e2eBindings,
  e2eBuildEnv,
  e2eWorkerOptions,
  loopbackOrigin,
} from './e2e-serve.mjs';

function forgedDemoKey(iss: string) {
  const claims = Buffer.from(
    JSON.stringify({ iss, role: 'service_role' })
  ).toString('base64url');
  return `e30.${claims}.unsigned`;
}

const localEnv = {
  INVENTORY_APP_URL: 'http://localhost:7815',
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:8001',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY: LOCAL_E2E_SUPABASE_SECRET_KEY,
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Storefront E2E server', () => {
  it('binds only loopback upstreams with pinned local demo keys', () => {
    expect(e2eBindings(localEnv)).toMatchObject({
      INVENTORY_APP_URL: 'http://localhost:7815',
      INTERNAL_WEB_API_ORIGIN: 'http://localhost:7803',
      SUPABASE_SERVER_URL: 'http://127.0.0.1:8001',
    });
  });

  it.each([
    ['INVENTORY_APP_URL', 'https://inventory.tuturuuu.com'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co'],
    ['SUPABASE_SERVER_URL', 'http://10.0.0.5:8001'],
    ['INTERNAL_WEB_API_ORIGIN', 'https://tuturuuu.com'],
  ])('refuses a non-loopback %s', (name, value) => {
    expect(() => e2eBindings({ ...localEnv, [name]: value })).toThrow(
      new RegExp(name)
    );
  });

  it('refuses the production profile', () => {
    expect(() =>
      e2eBindings({ ...localEnv, VITE_STOREFRONT_NATIVE_PROFILE: 'production' })
    ).toThrow(/production/u);
  });

  it('requires the local Supabase keys', () => {
    const { SUPABASE_SECRET_KEY: _secret, ...withoutSecret } = localEnv;
    expect(() => e2eBindings(withoutSecret)).toThrow(/SUPABASE_SECRET_KEY/u);
  });

  it.each([
    ['an opaque service key', 'sb_secret_not_local'],
    ['a project-issued key', forgedDemoKey('supabase')],
    ['an unsigned forged supabase-demo JWT', forgedDemoKey('supabase-demo')],
    [
      'the publishable key in the secret slot',
      LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
    ],
  ])('refuses %s as SUPABASE_SECRET_KEY', (_label, value) => {
    expect(() =>
      e2eBindings({ ...localEnv, SUPABASE_SECRET_KEY: value })
    ).toThrow(/approved local Supabase demo key/u);
  });

  it.each([
    ['an arbitrary publishable key', 'sb_publishable_local'],
    ['a cloud-like publishable key', 'sb_publishable_cloud_project'],
    ['an unsigned forged supabase-demo JWT', forgedDemoKey('supabase-demo')],
    ['the secret key in the publishable slot', LOCAL_E2E_SUPABASE_SECRET_KEY],
  ])('refuses %s as NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', (_label, value) => {
    expect(() =>
      e2eBindings({ ...localEnv, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: value })
    ).toThrow(/approved local Supabase demo key/u);
  });

  it('reads an https URL as non-loopback even on localhost', () => {
    expect(() => loopbackOrigin('X', 'https://localhost:7822')).toThrow(/X/u);
  });
});

describe('Storefront E2E build environment', () => {
  const runner = {
    ...localEnv,
    PATH: '/usr/bin',
    HOME: '/home/runner',
    CI: 'true',
    NODE_ENV: 'development',
    GITHUB_TOKEN: 'runner-token',
    NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
  };

  it('builds the staging profile from loopback values only', () => {
    const env = e2eBuildEnv(runner, e2eBindings(runner));
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/runner',
      VITE_STOREFRONT_NATIVE_PROFILE: 'staging',
      NEXT_PUBLIC_APP_URL: 'http://localhost:7822',
      NEXT_PUBLIC_STOREFRONT_APP_URL: 'http://localhost:7822',
      NEXT_PUBLIC_WEB_APP_URL: 'http://localhost:7803',
      NEXT_PUBLIC_INVENTORY_APP_URL: 'http://localhost:7815',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:8001',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_E2E_SUPABASE_PUBLISHABLE_KEY,
    });
  });
});

describe('Storefront E2E egress', () => {
  const bindings = e2eBindings(localEnv);
  const allowed = allowedEgressOrigins(localEnv, bindings);

  it.each([
    'https://tuturuuu.com/api/v1/workspaces',
    'https://abc.supabase.co/auth/v1/user',
    'https://localhost:7815/api',
    'http://10.0.0.5:8001/rest/v1/',
    'http://127.0.0.1:9999/internal',
    'http://localhost:6379/',
    'http://[::1]:8080/admin',
  ])('refuses %s', async (url) => {
    const fetchImpl = vi.fn();
    const egress = createAllowedEgress(allowed, fetchImpl);
    const response = await egress(new Request(url));
    expect(response.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('forwards configured loopback origins without following redirects', async () => {
    const fetchImpl = vi.fn(async () => new Response('ok'));
    const egress = createAllowedEgress(allowed, fetchImpl);
    const response = await egress(
      new Request('http://localhost:7815/api/v1/inventory/storefronts/demo', {
        method: 'POST',
        headers: { authorization: 'Bearer local' },
        body: '{}',
      })
    );
    expect(response.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [target, init] = fetchImpl.mock.calls[0] as [URL, RequestInit];
    expect(target.href).toBe(
      'http://localhost:7815/api/v1/inventory/storefronts/demo'
    );
    expect(init.redirect).toBe('manual');
  });
});

describe('Storefront E2E runtime options', () => {
  const bindings = e2eBindings(localEnv);
  const options = e2eWorkerOptions({
    configPath: '/scratch/dist/server/emitted-config.json',
    bindings,
    envFile: '/scratch/empty.env',
    registry: '/scratch/registry',
  });

  it('listens on 127.0.0.1:7822 with no remote bindings or provider auth', () => {
    expect(options.dev.server).toEqual({ hostname: '127.0.0.1', port: 7822 });
    expect(options.dev.remote).toBe(false);
    expect(options.dev.registry).toBe('/scratch/registry');
    expect(() => options.dev.auth()).toThrow(/forbidden/u);
    expect(options.sendMetrics).toBe(false);
  });

  it('reads only the empty env file and the explicit bindings', () => {
    expect(options.config).toBe('/scratch/dist/server/emitted-config.json');
    expect(options.envFiles).toEqual(['/scratch/empty.env']);
    expect(options.bindings.INVENTORY_APP_URL).toEqual({
      type: 'plain_text',
      value: 'http://localhost:7815',
    });
  });

  it('refuses unconfigured loopback ports in its default outboundService', async () => {
    const response = await options.dev.outboundService(
      new Request('http://127.0.0.1:9999/secret')
    );
    expect(response.status).toBe(403);
  });
});

describe('Storefront E2E local env files', () => {
  it.each(['.dev.vars', '.env', '.dev.vars.staging', '.env.local'])(
    'refuses a directory holding %s',
    async (name) => {
      const directory = await mkdtemp(join(tmpdir(), 'storefront-e2e-test-'));
      try {
        await writeFile(join(directory, name), 'SUPABASE_SECRET_KEY=real');
        await expect(assertNoLocalEnvFiles(directory)).rejects.toThrow(
          /local env files/u
        );
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  );

  it('accepts a directory with only the Worker and an example file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'storefront-e2e-test-'));
    try {
      await writeFile(join(directory, 'emitted-config.json'), '{}');
      await writeFile(join(directory, '.dev.vars.example'), '');
      await expect(assertNoLocalEnvFiles(directory)).resolves.toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('Storefront root hosts by profile', () => {
  it('answers the loopback E2E host only outside production', async () => {
    vi.stubEnv('VITE_STOREFRONT_NATIVE_PROFILE', 'staging');
    const staging = (await import('../start-bridge.config')).default;
    expect(staging.mounts?.rootHosts).toEqual([
      'store.tuturuuu.com',
      'storefront.tutur3u.com',
      'localhost:7822',
      '127.0.0.1:7822',
    ]);

    vi.resetModules();
    vi.stubEnv('VITE_STOREFRONT_NATIVE_PROFILE', 'production');
    const production = (await import('../start-bridge.config')).default;
    expect(production.mounts?.rootHosts).toEqual([
      'store.tuturuuu.com',
      'storefront.tutur3u.com',
    ]);
    expect(production.mounts?.mountHosts).toEqual(['tuturuuu.com']);
  });
});
