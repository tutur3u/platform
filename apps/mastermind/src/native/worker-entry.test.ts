import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import worker from '../../cloudflare/worker';
import type { MastermindEnvironment } from './auth';

vi.mock('@tanstack/react-start/server-entry', () => ({
  default: { fetch: () => new Response('rendered') },
}));

const current = randomBytes(48).toString('hex');
const next = randomBytes(48).toString('hex');
const base: MastermindEnvironment = {
  MASTERMIND_OWNER_EMAIL: 'owner@example.invalid',
  OWNER_IDS: 'owner',
  TUTURUUU_APP_COORDINATION_SECRET: current,
};
const outbound = vi.fn<typeof fetch>();
const login = (env: MastermindEnvironment) =>
  worker.fetch(new Request('https://mastermind.tuturuuu.com/login'), env);

beforeEach(() => {
  // The Worker serves nothing outside production mode.
  vi.stubEnv('NODE_ENV', 'production');
  outbound.mockReset();
  vi.stubGlobal('fetch', outbound);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('the Worker entry starts a sign-in with a usable signer configuration', async () => {
  for (const env of [
    base,
    { ...base, APP_COORDINATION_TOKEN_NEXT_SECRET: next },
    {
      ...base,
      APP_COORDINATION_TOKEN_NEXT_SECRET: next,
      APP_COORDINATION_TOKEN_SIGNER: 'next',
    },
  ]) {
    const response = await login(env);
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toContain('/login');
  }
});

test('the Worker entry answers 503 and starts no sign-in with a bad signer or slot', async () => {
  for (const bad of [
    { APP_COORDINATION_TOKEN_SIGNER: 'previous' },
    {
      APP_COORDINATION_TOKEN_NEXT_SECRET: next,
      APP_COORDINATION_TOKEN_SIGNER: 'Next',
    },
    { APP_COORDINATION_TOKEN_SIGNER: 'next' },
    { APP_COORDINATION_TOKEN_NEXT_SECRET: 'short' },
  ]) {
    const response = await login({ ...base, ...bad });
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('Service unavailable');
    expect(response.headers.get('Location')).toBeNull();
  }
  expect(outbound).not.toHaveBeenCalled();
});
