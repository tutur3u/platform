import { createPublicKey, verify } from 'node:crypto';

// Main's signed Type Check results, as the cache service hands them out. Only
// the signed index is used. The task files beside it are never unpacked.
export const SNAPSHOT_URL =
  'https://cache.tuturuuu.com/v1/snapshots/type-check';

// Public halves of main's signing key, as base64 SPKI. Without a key no result
// is trusted and the cache stays unused. A rotation lists both keys for a while.
export const SNAPSHOT_PUBLIC_KEYS: readonly string[] = [
  'MCowBQYDK2VwAyEADhqXHRXvtyJQaOTwD1A9xhKyhpukaf8Vv5BmbYnKI6E=',
];

const FORMAT = 3;
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_INDEX_BYTES = 1024 * 1024;
// Main signs an end date 72 hours after the check. Machines stop at 24 hours, so
// that they run everything again within a day once main sends nothing new. The
// service applies the same limit to the time of storing.
const SIGNED_MS = 72 * 60 * 60 * 1000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SKEW_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 45_000;

export interface MachineToken {
  id: string;
  secret: string;
}

export interface MainResults {
  commit: string;
  expires: number;
  results: Record<string, string>;
  run: number;
}

/** A plain reason why main's results cannot be used right now. */
export class CacheUnusableError extends Error {}

const REFUSALS: Record<number, string> = {
  302: 'this machine was refused',
  401: 'this machine was refused',
  403: 'this machine was refused',
  404: 'main has no current results',
  429: 'too many requests',
  503: 'the service is switched off',
};

async function readBounded(response: Response) {
  if (!response.body) throw new CacheUnusableError('the answer was empty');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks, bytes);
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new CacheUnusableError('the answer was too large');
    }
    chunks.push(value);
  }
}

function signedBy(body: string, signature: string, keys: readonly string[]) {
  const bytes = Buffer.from(signature, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== signature)
    return false;
  return keys.some((key) => {
    const publicKey = createPublicKey({
      key: Buffer.from(key, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return (
      publicKey.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(body), publicKey, bytes)
    );
  });
}

export function verifySnapshot(
  data: Buffer,
  run: number,
  options: { keys?: readonly string[]; now?: number } = {}
): MainResults {
  const now = options.now ?? Date.now();
  let index: { body?: unknown; signature?: unknown } | undefined;
  try {
    index = JSON.parse(data.toString('utf8'))?.index;
  } catch {
    throw new CacheUnusableError('the answer was not readable');
  }
  if (
    typeof index?.body !== 'string' ||
    typeof index.signature !== 'string' ||
    index.body.length > MAX_INDEX_BYTES ||
    !signedBy(index.body, index.signature, options.keys ?? SNAPSHOT_PUBLIC_KEYS)
  )
    throw new CacheUnusableError('the signature is not from main');

  // Signed by main from here on, but possibly for another purpose or time.
  const body = JSON.parse(index.body) as Record<string, unknown>;
  if (
    body.version !== FORMAT ||
    body.scope !== 'main' ||
    body.family !== 'type-check' ||
    body.run !== run ||
    typeof body.commit !== 'string' ||
    !/^[0-9a-f]{40}$/u.test(body.commit)
  )
    throw new CacheUnusableError('the results are of another kind');
  const signed = typeof body.expires === 'number' ? body.expires : Number.NaN;
  const expires = signed - SIGNED_MS + MAX_AGE_MS;
  if (!(expires > now && expires <= now + MAX_AGE_MS + SKEW_MS))
    throw new CacheUnusableError('the results are too old');

  const results: Record<string, string> = Object.create(null);
  for (const record of Object.values(body.tasks ?? {})) {
    const { machine, workspace } = (record ?? {}) as Record<string, unknown>;
    if (
      typeof workspace === 'string' &&
      /^(?:apps|packages)\/[\w.-]+$/u.test(workspace) &&
      typeof machine === 'string' &&
      /^v\d+-[0-9a-f]{64}$/u.test(machine)
    )
      results[workspace] = machine;
  }
  return { commit: body.commit, expires, results, run };
}

export async function fetchMainResults(
  token: MachineToken,
  options: {
    fetch?: typeof fetch;
    keys?: readonly string[];
    now?: number;
  } = {}
): Promise<MainResults> {
  if (!(options.keys ?? SNAPSHOT_PUBLIC_KEYS).length)
    throw new CacheUnusableError('this ttr version has no key of main');
  let data: Buffer;
  let run: number;
  try {
    const response = await (options.fetch ?? fetch)(SNAPSHOT_URL, {
      headers: {
        'CF-Access-Client-Id': token.id,
        'CF-Access-Client-Secret': token.secret,
      },
      // Access answers strangers with a redirect to its sign-in page. Following
      // it would send the token's headers along.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.headers.get('x-turbo-cache-denied') === 'stopped')
      throw new CacheUnusableError('main has stopped all reuse');
    if (response.status !== 200)
      throw new CacheUnusableError(
        REFUSALS[response.status] ?? `the service answered ${response.status}`
      );
    run = Number(response.headers.get('x-snapshot-run'));
    data = await readBounded(response);
  } catch (error) {
    if (error instanceof CacheUnusableError) throw error;
    // The original error may describe the request, so it is not passed on.
    throw new CacheUnusableError('the service could not be reached');
  }
  return verifySnapshot(data, run, options);
}
