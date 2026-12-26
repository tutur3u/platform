import { LumenError } from '../errors';
import { type Fetch, secureInit } from '../net/pinned-fetch';
import { signedRelease } from '../release-key';

export const MAX_BINARY = 512 * 1024 * 1024;
const MAX_METADATA = 64 * 1024;
/** Long enough for a slow line. What ends a bad download much sooner is the pace of its source. */
const BINARY_MS = 2 * 60 * 60 * 1000;
const VERSION = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;

/** One place that has every file of a release. An attempt takes all its files from the same one. */
export interface Source {
  base: string;
  /** Names the newest version, in at most so many bytes. */
  newest: { path: string; limit: number; read: (text: string) => unknown };
  files: (version: string) => string;
  /** Hosts besides `base` that a redirect may lead to. Without them every redirect is refused. */
  redirects?: ReadonlySet<string>;
  /** How long one small file may take. */
  smallMs: number;
  /** The least that has to arrive of an executable in each stretch of time, counted from the question on. */
  pace: { ms: number; bytes: number };
}

export const OURS: Source = {
  base: 'https://tuturuuu.com/lumen/download/',
  // Programs before 0.7.3 ask `latest.json`, which stays at 0.7.3, and then find newer versions at GitHub.
  newest: { path: 'latest-2.json', limit: 1024, read: (text) => (JSON.parse(text) as { version?: unknown } | null)?.version },
  files: (version) => `${version}/`,
  // It has to be quick, as GitHub has the same files.
  smallMs: 10_000,
  pace: { ms: 20_000, bytes: 1024 * 1024 },
};

export const GITHUB: Source = {
  base: 'https://github.com/tutur3u/platform/releases/',
  newest: { path: 'download/lumen-latest/VERSION', limit: MAX_METADATA, read: (text) => text },
  files: (version) => `download/lumen-v${version}/`,
  redirects: new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']),
  smallMs: 30_000,
  // It may be slow, but not stand still.
  pace: { ms: 60_000, bytes: 1 },
};

/** A source did not deliver, or what it delivered failed a check. Faults of this computer are never one of these. */
export class SourceFault extends Error {
  constructor(readonly fault: unknown) {
    super('A release source failed.');
  }
}

export const invalidRelease = () => new SourceFault(new LumenError('update_release', 502, 'Invalid Lumen release metadata.'));

/**
 * Looks at our own address, and at GitHub too if ours names nothing newer or anything fails there, so ours can be behind
 * without holding anybody back. An attempt installs one version whole from one source. If both fail, the person reads
 * what was wrong at GitHub.
 */
export async function fromSources(
  request: Fetch, current: string, attempt: (source: Source, next: string) => Promise<string>,
  [ours, github]: readonly [Source, Source] = [OURS, GITHUB],
): Promise<string> {
  const none = `Lumen ${current} is up to date.`;
  let nothing = false;
  try {
    const { next, delta } = await newest(request, ours, current);
    if (delta > 0) return await attempt(ours, next);
    nothing = true;
  } catch (error) {
    if (!(error instanceof SourceFault)) throw error;
  }
  let theirs: Awaited<ReturnType<typeof newest>>;
  try {
    theirs = await newest(request, github, current);
  } catch (error) {
    if (!(error instanceof SourceFault)) throw error;
    // Ours did answer, and the next look asks both again.
    if (nothing) return none;
    throw error.fault;
  }
  const { next, delta } = theirs;
  if (delta === 0) return none;
  if (delta < 0) throw new LumenError('update_downgrade', 409, `Refusing to downgrade Lumen from ${current} to ${next}.`);
  try {
    return await attempt(github, next);
  } catch (error) {
    throw error instanceof SourceFault ? error.fault : error;
  }
}

/** Waits for a source until the signal ends it, also when the connection does not notice. What fails here is its fault. */
function delivered<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const fail = (error: unknown) => reject(new SourceFault(error));
    const stop = () => fail(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    void work.then(resolve, fail).finally(() => signal.removeEventListener('abort', stop));
  });
}

// GitHub redirects to short-lived signed asset URLs. Never log these URLs or
// forward credentials, and check every redirect before making the next request.
// The answer and every single read have an end, so a server that goes silent
// can never hold this up.
export async function download(request: Fetch, source: Source, path: string, limit: number, write: (chunk: Uint8Array) => Promise<void>) {
  const large = limit === MAX_BINARY;
  const control = new AbortController();
  const { signal } = control;
  const stop = () => control.abort(new Error('This release source is too slow.'));
  let bytes = 0;
  let before = 0;
  const end = setTimeout(stop, large ? BINARY_MS : source.smallMs);
  const watch = large ? setInterval(() => {
    if (bytes - before < source.pace.bytes) stop();
    before = bytes;
  }, source.pace.ms) : undefined;
  try {
    let url = new URL(source.base + path);
    for (let hop = 0; hop <= 5; hop++) {
      if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !(url.href.startsWith(source.base) || source.redirects?.has(url.hostname))) break;
      const response = await delivered(signal, request(url, { ...secureInit({ signal }), redirect: 'manual' }));
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        void response.body?.cancel().catch(() => {});
        if (!location || !source.redirects) break;
        const next = URL.parse(location, url.href);
        if (!next) break;
        url = next;
        continue;
      }
      if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit) {
        void response.body?.cancel().catch(() => {});
        break;
      }
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await delivered(signal, reader.read());
          if (done) break;
          bytes += value.length;
          if (bytes > limit) throw invalidRelease();
          await write(value);
        }
      } finally {
        void reader.cancel().catch(() => {});
      }
      if (bytes > 0) return bytes;
      break;
    }
    throw new SourceFault(new LumenError('update_download', 502, 'Could not download the Lumen release.'));
  } finally {
    clearTimeout(end);
    clearInterval(watch);
  }
}

/** Says where the new version comes from and, every few seconds, how much is here, so nobody ends a slow download halfway. */
export function progress(say: (text: string) => void = () => {}, source: Source, version: string, everyMs = 10_000) {
  say(`Downloading Lumen ${version} from ${new URL(source.base).hostname}. This can take a while on a slow connection.`);
  let bytes = 0;
  let said = Date.now();
  return (chunk: Uint8Array) => {
    bytes += chunk.length;
    if (Date.now() - said < everyMs) return;
    said = Date.now();
    say(`${Math.floor(bytes / 1_000_000)} MB so far.`);
  };
}

async function metadata(request: Fetch, source: Source, path: string, limit = MAX_METADATA) {
  const chunks: Uint8Array[] = [];
  await download(request, source, path, limit, async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

/** The newest version a source names, compared with the installed one: 0 when they are the same, below 0 when it is older. */
export async function newest(request: Fetch, source: Source, current: string) {
  const text = await metadata(request, source, source.newest.path, source.newest.limit);
  let next: unknown;
  try {
    next = source.newest.read(text);
  } catch {
    throw invalidRelease();
  }
  if (typeof next !== 'string' || !VERSION.test(current) || !VERSION.test(next)) throw invalidRelease();
  const previous = current.split('.').map(Number);
  const delta = next.split('.').map((part, i) => Number(part) - previous[i]!).find((value) => value !== 0) ?? 0;
  return { next, delta };
}

/** The digest of one release file. A version about to be installed must also carry the release signature. */
export async function checksum(request: Fetch, source: Source, version: string, name: string, install?: { key?: string }) {
  const sums = await metadata(request, source, `${source.files(version)}SHA256SUMS`);
  if (install) {
    const signature = await metadata(request, source, `${source.files(version)}SHA256SUMS.sig`);
    if (!signedRelease(version, `${sums}\n`, signature, install.key)) {
      throw new SourceFault(new LumenError('update_signature', 502, 'This Lumen release is not signed by its publisher. Nothing was changed.'));
    }
  }
  const matches = sums.split(/\r?\n/).filter((line) => line.split(/\s+/)[1] === name);
  const digest = matches[0]?.split('  ')[0];
  if (matches.length !== 1 || !digest || !/^[0-9a-f]{64}$/.test(digest) || matches[0] !== `${digest}  ${name}`) throw invalidRelease();
  return digest;
}
