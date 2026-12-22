import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRODUCTION_DEFINES } from './build-defines';
import { signingKeySecretName } from './input';

// The signer has no public ingress: every caller arrives through a service
// binding to a named entry point, and the shipped config signs nothing.
const config = readFileSync(
  new URL('../cloudflare.config.ts', import.meta.url),
  'utf8'
);
const code = config
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

const TEXT = [
  'SSO_SIGNER_ENV',
  'SSO_SIGNER_FENCE_FLOOR',
  'SSO_SIGNER_DAILY_BUDGET',
  'SSO_SIGNER_KEYS',
  'SSO_SIGNER_PERMIT_PUBLIC_KEY',
  'SSO_SIGNER_TRANSACTION_CHECK',
];

/** The bindings a build with exactly these variables emits. */
async function emitted(variables: Record<string, string> = {}) {
  vi.resetModules();
  for (const name of [...TEXT, 'SSO_SIGNER_HYPERDRIVE_ID'])
    vi.stubEnv(name, variables[name]);
  const { default: built } = await import('../cloudflare.config');
  return built.worker.env as unknown as Record<string, Record<string, unknown>>;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('signer Worker config', () => {
  it('keeps workers.dev and preview URLs off', () => {
    expect(code).toMatch(/workersDev:\s*false/u);
    expect(code).toMatch(/previewUrls:\s*false/u);
  });

  it('declares no routes or custom domains', () => {
    expect(code).not.toMatch(/\broutes?\b|customDomains?|\bdomains?\s*:/u);
  });

  it('ships every value empty, and no signing key, when nothing is set', async () => {
    const env = await emitted();
    for (const name of TEXT)
      expect(env[name], name).toMatchObject({ type: 'text', value: '' });
    expect(env.SSO_SIGNER_DB).toMatchObject({
      type: 'hyperdrive',
      id: '0'.repeat(32),
    });
    expect(
      Object.keys(env).filter((name) => name.startsWith('SSO_SIGNING_KEY_'))
    ).toEqual([]);
  });

  it('takes each value from the build and requires one secret per mapped kid', async () => {
    const values = {
      ...Object.fromEntries(TEXT.map((name) => [name, `value of ${name}`])),
      SSO_SIGNER_KEYS: JSON.stringify({ 'saml-1': {}, 'saml-2': {} }),
      SSO_SIGNER_HYPERDRIVE_ID: 'a'.repeat(32),
    };
    const env = await emitted(values);
    for (const name of TEXT)
      expect(env[name], name).toMatchObject({
        type: 'text',
        value: values[name as keyof typeof values],
      });
    expect(env.SSO_SIGNER_DB).toMatchObject({ id: 'a'.repeat(32) });
    for (const kid of ['saml-1', 'saml-2'])
      expect(env[signingKeySecretName(kid)], kid).toMatchObject({
        type: 'secret',
      });
  });

  it('holds no credential', () => {
    expect(code).not.toMatch(/connectionString|postgres(?:ql)?:\/\//u);
  });

  it('builds the deployed Worker with the unchecked path compiled out', () => {
    const vite = readFileSync(
      new URL('../vite.config.ts', import.meta.url),
      'utf8'
    );
    expect(vite).toMatch(/define:\s*\{\s*\.\.\.PRODUCTION_DEFINES\s*\}/u);
    expect(PRODUCTION_DEFINES).toEqual({ __SSO_SIGNER_UNCHECKED__: 'false' });
  });

  it('runs under nodejs_compat', () => {
    expect(code).toMatch(/compatibilityFlags:\s*\['nodejs_compat'\]/u);
  });

  it('keeps invocation logs off, so no request header is recorded', () => {
    expect(code).toMatch(/invocationLogs:\s*false/u);
    expect(code).not.toMatch(/invocationLogs:\s*true/u);
    expect(code).not.toMatch(/logpush|tail_consumers|tailConsumers/iu);
  });

  it('keeps every Durable Object on SQLite storage', () => {
    expect(
      code.match(/exports\.durableObject\(\{ storage: 'sqlite' \}\)/gu)
    ).toHaveLength(3);
  });
});
