import { afterEach, expect, it, vi } from 'vitest';
import { createCredentialStore } from '../credential-store';
import { runUpskiiCommand } from './index';
import { readUpskiiQaBearer } from './qa-credential';

afterEach(() => {
  process.exitCode = undefined;
});

it('uses the fleet Keychain fallback for external QA against explicit prod', async () => {
  const token = crypto.randomUUID();
  const user = {
    userId: crypto.randomUUID(),
    email: 'qa-fleet+fixture-run-teacher@tuturuuu.com',
    runLabel: 'fixture-run',
    role: 'teacher',
    state: 'active',
  };
  const store = createCredentialStore({ env: {} });
  const get = vi.spyOn(store, 'get').mockResolvedValue(null);
  const readLegacyQaBearer = vi.fn(async () => token);
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(String(input)).toBe('https://admin.upskii.com/api/admin/qa/users');
    expect(new Headers(init?.headers).get('authorization')).toBe(
      'Bearer ' + token
    );
    expect(init?.redirect).toBe('error');
    return Response.json({ users: [user], more: false });
  });
  const write = vi.fn();
  const writeErr = vi.fn();
  await runUpskiiCommand(['qa', 'users', 'list', '--env', 'prod', '--json'], {
    credentialStore: store,
    readLegacyQaBearer,
    fetch,
    write,
    writeErr,
  });
  expect(get).toHaveBeenCalledWith({
    env: 'prod',
    family: 'upskii-qa',
    profile: 'default',
  });
  expect(readLegacyQaBearer).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
  expect(writeErr).not.toHaveBeenCalled();
  const output = write.mock.calls[0]?.[0] ?? '';
  expect(output).not.toContain(token);
  expect(JSON.parse(output)).toMatchObject({ env: 'prod', users: [user] });
});

it.each([
  ['staging', 'default'],
  ['prod', 'custom'],
] as const)(
  'does not read the production fleet keychain for %s/%s',
  async (env, profile) => {
    const readLegacyBearer = vi.fn();
    const store = { get: vi.fn(async () => null) };
    await expect(
      readUpskiiQaBearer({ env, profile, store, readLegacyBearer })
    ).resolves.toBeNull();
    expect(readLegacyBearer).not.toHaveBeenCalled();
  }
);

it('prefers the production credential configured in the scoped store', async () => {
  const token = crypto.randomUUID();
  const readLegacyBearer = vi.fn();
  const store = createCredentialStore({
    env: { TTR_UPSKII_QA_TOKEN_PROD: token },
  });
  await expect(
    readUpskiiQaBearer({ env: 'prod', store, readLegacyBearer })
  ).resolves.toBe(token);
  expect(readLegacyBearer).not.toHaveBeenCalled();
});
