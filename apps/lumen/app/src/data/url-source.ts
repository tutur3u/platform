import { lookup } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { parse as parseIp, process as mapIp } from 'ipaddr.js';
import robotsParser from 'robots-parser';
import { LumenError } from '../errors';

const USER_AGENT = 'LumenResearch/1.0';
const TIME_LIMIT = 18_000;
const URL_BYTES = 2 * 1024 * 1024;

export function readPublicUrl(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new LumenError('data_url_invalid');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.password || url.username || url.href.length > 2_000) {
    throw new LumenError('data_url_invalid');
  }
  url.hash = '';
  return url;
}

function publicAddress(ip: string) {
  try {
    return mapIp(ip).range() === 'unicast' && parseIp(ip).range() !== 'ipv4Mapped';
  } catch {
    return false;
  }
}

interface Download {
  status: number;
  headers: Headers;
  bytes: Buffer;
}

async function download(url: URL, limit: number, signal: AbortSignal): Promise<Download> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(host, { all: true });
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) {
    throw new LumenError('data_url_private');
  }
  // DNS is resolved once and the socket is pinned to that address. TLS still checks the original hostname.
  const { address, family } = addresses[0]!;
  const send = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const operation = send(url, {
      family, signal,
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
      let size = 0;
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) {
          operation.destroy(new LumenError('data_size', 413));
        } else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ status, headers, bytes: Buffer.concat(chunks, size) }));
    });
    operation.on('error', reject);
    operation.end();
  });
}

export async function fetchPublicDocument(input: string, cancellation?: AbortSignal) {
  const timeout = AbortSignal.timeout(TIME_LIMIT);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  let url = readPublicUrl(input);
  try {
    for (let hops = 0; hops < 5; hops += 1) {
      const robotsUrl = new URL('/robots.txt', url);
      const robots = await download(robotsUrl, 256 * 1024, signal);
      if (robots.status >= 200 && robots.status < 300) {
        const rules = robotsParser(robotsUrl.href, robots.bytes.toString('utf8'));
        if (rules.isAllowed(url.href, USER_AGENT) === false) throw new LumenError('data_url_robots', 403);
      } else if (robots.status !== 404 && robots.status !== 410) {
        throw new LumenError('data_url_robots', 403);
      }
      const result = await download(url, URL_BYTES, signal);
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
    if (error instanceof LumenError) throw error;
  }
  throw new LumenError('data_url_failed', 502);
}
