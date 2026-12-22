import { isIP } from 'node:net';
import { LumenError } from '../errors';

/**
 * Whether a host is this computer or a private network address: a local model server
 * is never reached on the public internet.
 */
export function isLocalHost(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const version = isIP(host);
  if (version === 4) {
    const [a = 0, b = 0] = host.split('.').map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (version === 6) {
    return host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  return false;
}

/**
 * A local provider's base URL, normalised: http or https, a local host, no credentials,
 * query or fragment, and no trailing slash.
 */
export function parseLocalBaseURL(input: unknown): string {
  if (typeof input !== 'string' || input.length > 300) throw new LumenError('invalid_base_url');
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new LumenError('invalid_base_url');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new LumenError('invalid_base_url');
  }
  if (!isLocalHost(url.hostname)) throw new LumenError('base_url_not_local');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
