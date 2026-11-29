import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CliEnv } from '../cli-env';
import { createCredentialStore } from '../credential-store';

async function readFleetKeychainBearer() {
  if (process.platform !== 'darwin') return null;
  try {
    const { stdout } = await promisify(execFile)(
      '/usr/bin/security',
      [
        'find-generic-password',
        '-s',
        'com.upskii.qa-provisioner.production',
        '-a',
        'fleet',
        '-w',
      ],
      { timeout: 10_000, maxBuffer: 8192 }
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export async function readUpskiiQaBearer({
  env,
  profile = 'default',
  store = createCredentialStore(),
  readLegacyBearer = readFleetKeychainBearer,
}: {
  env: CliEnv;
  profile?: string;
  store?: Pick<ReturnType<typeof createCredentialStore>, 'get'>;
  readLegacyBearer?: () => Promise<string | null>;
}): Promise<string | null> {
  const record = await store.get({ env, family: 'upskii-qa', profile });
  if (record?.secret) return record.secret.trim();
  if (env === 'prod' && profile === 'default') return readLegacyBearer();
  return null;
}
