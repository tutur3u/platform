import { execFileSync } from 'node:child_process';
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from 'node:crypto';
import { join } from 'node:path';
import {
  type CacheEntry,
  ciCacheHome,
  createCiCache,
  rateFloor,
  type Upstream,
} from './ci-cache';
import { GITHUB_API, githubUpstream, resolveGithubToken } from './ci-github';

export function githubOrigin(host: string) {
  if (host === 'github.com' || host.endsWith('.ghe.com')) {
    return host === 'github.com' ? GITHUB_API : `https://api.${host}`;
  }
  return `https://${host}/api/v3`;
}

export function githubHost(value: string) {
  if (
    !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/iu.test(
      value
    )
  )
    throw new Error('Expected a GitHub hostname.');
  return value.toLowerCase();
}

function sealedEntries(token: string) {
  const derive = (label: string) => createHmac('sha256', token).update(label);
  const encryptionKey = derive('ttr CI cache encryption v1').digest();
  return {
    key: (key: string) =>
      derive('ttr CI cache identity v1\0').update(key).digest('hex'),
    seal(entry: CacheEntry) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
      cipher.setAAD(Buffer.from(entry.key));
      const ciphertext = Buffer.concat([
        cipher.update(Buffer.from(JSON.stringify(entry), 'utf8')),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
        'base64'
      );
    },
    open(serialized: string, key: string): CacheEntry {
      const buffer = Buffer.from(serialized, 'base64');
      const decipher = createDecipheriv(
        'aes-256-gcm',
        encryptionKey,
        buffer.subarray(0, 12)
      );
      decipher.setAAD(Buffer.from(key));
      decipher.setAuthTag(buffer.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          decipher.update(buffer.subarray(28)),
          decipher.final(),
        ]).toString('utf8')
      ) as CacheEntry;
    },
  };
}

export function githubCache(
  options: {
    host?: string;
    realGh?: string;
    env?: NodeJS.ProcessEnv;
    graphql?: (token: () => string) => Upstream;
    fetchImpl?: typeof fetch;
    now?: () => number;
  } = {}
) {
  const host = githubHost(options.host ?? 'github.com');
  const env = options.env ?? process.env;
  const credentialEnv =
    host === 'github.com' || host.endsWith('.ghe.com')
      ? env
      : {
          GH_TOKEN: env.GH_ENTERPRISE_TOKEN,
          GITHUB_TOKEN: env.GITHUB_ENTERPRISE_TOKEN,
        };
  const token = resolveGithubToken(credentialEnv, () =>
    execFileSync(
      options.realGh ?? 'gh',
      ['auth', 'token', '--hostname', host],
      {
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 10_000,
      }
    )
  );
  const root = ciCacheHome(env);
  const dir = host === 'github.com' ? root : join(root, 'hosts', host);
  return createCiCache({
    dir: options.graphql ? join(dir, 'graphql') : dir,
    upstream:
      options.graphql?.(() => token) ??
      githubUpstream(() => token, options.fetchImpl),
    floor: rateFloor(env),
    entries: sealedEntries(token),
    now: options.now,
  });
}
