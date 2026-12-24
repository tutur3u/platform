import { LumenError } from '../errors';
import type { KeyUse } from '../secrets/key-reads';
import type { SecretName, SecretStore } from '../secrets/store';
import { GENERATION_LIMITS, withinBound } from './service';

/** The key of `provider` for a request the person makes now, with time for them to answer the system's prompt. */
export async function askedKey(secrets: Pick<SecretStore, 'get'>, provider: SecretName, signal?: AbortSignal, use?: Exclude<KeyUse, 'background'>) {
  const key = await withinBound(secrets.get(provider, use), GENERATION_LIMITS.answerMs, signal);
  if (!key) throw new LumenError('key_missing');
  return key;
}
