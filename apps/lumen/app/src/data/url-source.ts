import { request as http } from 'node:http';
import { request as https } from 'node:https';
import robotsParser from 'robots-parser';
import { LumenError, offlineStopped } from '../errors';
import { offlineClosings, refuseOffline, untilOffline } from '../net/offline';
import { publicUrl, resolvePublic } from '../net/public-address';

const USER_AGENT = 'LumenResearch/1.0';
const TIME_LIMIT = 18_000;
const URL_BYTES = 2 * 1024 * 1024;
const PACKED = new Set(['gzip', 'x-gzip', 'deflate', 'compress', 'x-compress', 'br', 'zstd', 'dcb', 'dcz']);

/** Some sites put a character set or 'none' here even after being asked for plain text. */
export function packed(headers: Headers) {
  return headers.get('content-encoding')?.split(',').some((value) => PACKED.has(value.trim().toLowerCase())) ?? false;
}

export function announcedSize(headers: Headers) {
  if (headers.has('transfer-encoding')) return 0;
  const value = headers.get('content-length')?.trim();
  return value && /^\d+$/.test(value) ? Number(value) : 0;
}

export function readPublicUrl(input: string) {
  const url = publicUrl(input);
  if (!url) throw new LumenError('data_url_invalid');
  return url;
}

interface Download {
  status: number;
  headers: Headers;
  bytes: Buffer;
}

/** What a response tells, in any order. */
interface Sender {
  on(event: 'data', heard: (chunk: Buffer) => void): unknown;
  on(event: 'end', heard: () => void): unknown;
  on(event: 'error', heard: (error: Error) => void): unknown;
}

/** All that a sender sends, or a refusal. `told` is the length it named itself, 0 without one. */
export function whole(from: Sender, { limit, large, told }: { limit: number; large: string; told: number }) {
  return new Promise<Buffer>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const decide = (error?: Error) => {
      if (told > limit || size > limit) reject(new LumenError(large, 413));
      else if (error) reject(error);
      else if (size < told) reject(new LumenError('data_url_failed', 502));
      else resolve(Buffer.concat(chunks));
    };
    from.on('error', decide);
    if (told > limit) return decide();
    from.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) decide();
      else chunks.push(chunk);
    });
    from.on('end', () => decide());
  });
}

/** `large` is what is said when there is more than `limit`. */
export async function download(url: URL, limit: number, asked: AbortSignal, large = 'data_url_large', find: typeof resolvePublic = resolvePublic): Promise<Download> {
  const signal = untilOffline(asked);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const place = await find(host, signal);
  signal.throwIfAborted();
  // Lumen may have gone offline while the name was looked up.
  refuseOffline();
  if (!place) throw new LumenError('data_url_private');
  // DNS is resolved once and the socket is pinned to that address. TLS still checks the original hostname.
  const { address, family } = place;
  const send = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const operation = send(url, {
      family, signal,
      // No connection is kept for later.
      agent: false,
      lookup: (_host, _opts, callback) => callback(null, address, family),
      headers: { 'user-agent': USER_AGENT, 'accept': 'text/html, text/plain, application/json;q=0.8', 'accept-encoding': 'identity' },
    }, (response) => {
      const status = response.statusCode ?? 502;
      const headers = new Headers();
      for (const [key, value] of Object.entries(response.headers)) {
        if (typeof value === 'string') headers.set(key, value);
      }
      if (status < 200 || status >= 300) {
        response.destroy();
        resolve({ status, headers, bytes: Buffer.alloc(0) });
        return;
      }
      if (status === 206 || packed(headers)) {
        reject(new LumenError(status === 206 ? 'data_url_failed' : 'data_url_packed', status === 206 ? 502 : 415));
        response.destroy();
        return;
      }
      const told = announcedSize(headers);
      whole(response, { limit, large, told }).then((bytes) => resolve({ status, headers, bytes }), (error) => {
        reject(error);
        operation.destroy();
      });
    });
    operation.on('error', reject);
    operation.end();
  });
}

/** `get` is only another one in tests, whose server has no public address. */
export async function fetchPublicDocument(input: string, cancellation?: AbortSignal, get = download) {
  refuseOffline();
  const timeout = AbortSignal.timeout(TIME_LIMIT);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  const closings = offlineClosings();
  let url = readPublicUrl(input);
  try {
    for (let hops = 0; hops < 5; hops += 1) {
      const robotsUrl = new URL('/robots.txt', url);
      const robots = await get(robotsUrl, 256 * 1024, signal, 'data_url_failed').catch((error) => {
        if (error instanceof LumenError && error.code === 'data_url_packed') throw new LumenError('data_url_rules_packed', 415);
        throw error;
      });
      if (robots.status >= 200 && robots.status < 300) {
        const rules = robotsParser(robotsUrl.href, robots.bytes.toString('utf8'));
        if (rules.isAllowed(url.href, USER_AGENT) === false) throw new LumenError('data_url_robots', 403);
      } else if (robots.status !== 404 && robots.status !== 410) {
        throw new LumenError('data_url_robots', 403);
      }
      const result = await get(url, URL_BYTES, signal);
      if (result.status >= 300 && result.status < 400) {
        const location = result.headers.get('location');
        if (!location) break;
        url = readPublicUrl(new URL(location, url).href);
        continue;
      }
      const mime = result.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
      if (result.status >= 200 && result.status < 300 && ['text/html', 'text/plain', 'text/markdown', 'application/json'].includes(mime)) {
        return { url: url.href, title: url.hostname, mime, bytes: result.bytes };
      }
      throw new LumenError('data_url_format', 415);
    }
  } catch (error) {
    if (offlineClosings() !== closings) throw offlineStopped();
    if (error instanceof LumenError) throw error;
  }
  throw new LumenError('data_url_failed', 502);
}
