import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLI_EXIT } from '../cli-contracts';
import { createCredentialStore } from '../credential-store';
import { runUpskiiCommand } from './index';
import { readUpskiiQaBearer } from './qa-credential';

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFile: vi.fn(() => {
    throw new Error('Unexpected direct Keychain lookup');
  }),
}));

const profile = {
  env: 'prod',
  family: 'upskii-qa',
  profile: 'default',
} as const;
const platform = Object.getOwnPropertyDescriptor(process, 'platform');
let homeDir: string;

beforeEach(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'upskii-qa-profile-'));
  // Exercise the legacy macOS branch even when the test runs on Linux.
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  vi.mocked(execFile).mockClear();
});

afterEach(async () => {
  process.exitCode = undefined;
  if (platform) Object.defineProperty(process, 'platform', platform);
  await rm(homeDir, { recursive: true, force: true });
});

async function expectMissingProfile(
  credentialStore: ReturnType<typeof createCredentialStore>
) {
  const fetch = vi.fn();
  const write = vi.fn();
  const writeErr = vi.fn();
  await runUpskiiCommand(['qa', 'users', 'list', '--env', 'prod', '--json'], {
    credentialStore,
    fetch,
    write,
    writeErr,
  });
  expect(process.exitCode).toBe(CLI_EXIT.auth);
  expect(JSON.parse(writeErr.mock.calls[0]?.[0] ?? '')).toMatchObject({
    ok: false,
    error: {
      code: 'UPSKII_QA_AUTH_REQUIRED',
      hint: expect.stringContaining(
        'ttr external upskii auth login --mode qa --env prod --profile default --token-stdin --yes'
      ),
    },
  });
  expect(execFile).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
}

it('requires a configured production profile without reading the legacy Keychain', async () => {
  const exec = vi.fn();
  const store = createCredentialStore({ homeDir, env: {}, exec });
  await expectMissingProfile(store);
  expect(exec).not.toHaveBeenCalled();
});

it('requires a fresh production profile after logout without reading the legacy Keychain', async () => {
  const exec = vi.fn(async () => ({ ok: true, stdout: '', stderr: '' }));
  const store = createCredentialStore({ homeDir, env: {}, exec });
  const secret = crypto.randomUUID();
  await store.set({ ...profile, backend: 'file', secret, scopes: ['qa:list'] });
  await expect(readUpskiiQaBearer({ env: 'prod', store })).resolves.toBe(
    secret
  );
  const write = vi.fn();
  await runUpskiiCommand(
    ['auth', 'logout', '--mode', 'qa', '--env', 'prod', '--yes', '--json'],
    { credentialStore: store, write }
  );
  expect(JSON.parse(write.mock.calls[0]?.[0] ?? '')).toMatchObject({
    removed: true,
  });
  exec.mockClear();

  await expectMissingProfile(store);
  expect(exec).not.toHaveBeenCalled();
});

it('uses the production credential configured in the scoped store', async () => {
  const secret = crypto.randomUUID();
  const store = createCredentialStore({
    homeDir,
    env: { TTR_UPSKII_QA_TOKEN_PROD: secret },
  });
  await expect(readUpskiiQaBearer({ env: 'prod', store })).resolves.toBe(
    secret
  );
  expect(execFile).not.toHaveBeenCalled();
});
