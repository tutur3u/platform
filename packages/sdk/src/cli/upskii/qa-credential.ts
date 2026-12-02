import type { CliEnv } from '../cli-env';
import { createCredentialStore } from '../credential-store';

export async function readUpskiiQaBearer({
  env,
  profile = 'default',
  store = createCredentialStore(),
}: {
  env: CliEnv;
  profile?: string;
  store?: Pick<ReturnType<typeof createCredentialStore>, 'get'>;
}): Promise<string | null> {
  const record = await store.get({ env, family: 'upskii-qa', profile });
  return record?.secret.trim() || null;
}
