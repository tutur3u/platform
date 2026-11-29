import { HOP_HEADER } from './forwarding-headers';
import { withOriginAuth } from './origin-ip-proof';

export function hasAmbiguousOriginPath(request: Request) {
  const { pathname, search } = new URL(request.url);
  return (
    /^\/(?:\/|%2f|%5c)/iu.test(pathname) ||
    /^[^?#]*\\/u.test(request.url) ||
    /[\r\n\t]/u.test(request.url) ||
    /%0[ad]/iu.test(pathname + search)
  );
}

const FORWARDED_HOST = 'x-forwarded-host';
const FORWARDED_PROTO = 'x-forwarded-proto';

/**
 * The origin request. Client-supplied X-Forwarded-Host/-Proto never reach the
 * origin: the gateway states the public host itself, so an origin that trusts
 * these headers (the marketing Worker) builds public URLs, never spoofed ones.
 * A client-sent origin proof never passes: only web families receive one.
 */
export function originRequest(
  request: Request,
  origin: URL,
  publicHost: string | undefined
) {
  if (hasAmbiguousOriginPath(request)) {
    throw new TypeError('Invalid gateway forwarding URL');
  }
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new TypeError('Invalid gateway HTTP origin');
  }
  const incoming = new URL(request.url);
  const target = new URL(origin.origin);
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  if (target.origin !== origin.origin)
    throw new Error('Gateway origin mismatch');
  const outgoing = new Request(target, request);
  outgoing.headers.set(HOP_HEADER, '1');
  for (const name of [...outgoing.headers.keys()]) {
    if (name.toLowerCase().startsWith('x-vercel-'))
      outgoing.headers.delete(name);
  }
  withOriginAuth(outgoing.headers, null);
  outgoing.headers.delete(FORWARDED_HOST);
  outgoing.headers.delete(FORWARDED_PROTO);
  if (publicHost) {
    outgoing.headers.set(FORWARDED_HOST, publicHost);
    outgoing.headers.set(FORWARDED_PROTO, 'https');
  }
  return outgoing;
}
