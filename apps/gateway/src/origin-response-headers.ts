/** A copy of the response whose Link header names the public host. */
export function withPublicLink(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const copy = new Response(response.body, response);
  rewriteLinkHeader(copy, origin, publicHost);
  return copy;
}

/** Maps origin-host URLs in a Link header (hreflang alternates) to the public host. */
export function rewriteLinkHeader(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const link = response.headers.get('link');
  if (!link || !publicHost) return;
  const escaped = origin.host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rewritten = link.replace(
    new RegExp(`https?://${escaped}`, 'gi'),
    `https://${publicHost}`
  );
  if (rewritten !== link) response.headers.set('link', rewritten);
}

/**
 * Absolute origin-host URLs carried in a public-host Location's query (for
 * example the sign-in `returnUrl`) point at the public host instead. Only
 * top-level parameters whose whole value is an origin-host URL change.
 */
function rewriteOriginQueryUrls(target: URL, origin: URL, publicHost: string) {
  const raw = target.search.slice(1);
  if (!raw) return false;
  let changed = false;
  // Only the changed parameter is re-encoded; every other byte of the query
  // (sibling encodings, signatures, duplicate keys, order) is kept verbatim.
  const segments = raw.split('&').map((segment) => {
    const equals = segment.indexOf('=');
    if (equals < 0) return segment;
    let value: string;
    try {
      value = decodeURIComponent(segment.slice(equals + 1).replace(/\+/g, ' '));
    } catch {
      return segment;
    }
    let nested: URL;
    try {
      nested = new URL(value);
    } catch {
      return segment;
    }
    if (nested.host !== origin.host) return segment;
    nested.protocol = 'https:';
    nested.host = publicHost;
    changed = true;
    return `${segment.slice(0, equals + 1)}${encodeURIComponent(nested.toString())}`;
  });
  if (changed) target.search = `?${segments.join('&')}`;
  return changed;
}

/** Maps an origin-host Location (and origin-host URLs in its query) to the public host. */
export function rewriteLocation(
  response: Response,
  origin: URL,
  publicHost: string | undefined
) {
  const location = response.headers.get('location');
  if (
    !location ||
    !publicHost ||
    response.status < 300 ||
    response.status > 399
  ) {
    return;
  }
  let target: URL;
  let relative = false;
  try {
    target = new URL(location);
  } catch {
    // A relative Location resolves against the public host; only its query
    // can still name the origin host.
    try {
      target = new URL(location, `https://${publicHost}`);
      relative = true;
    } catch {
      return;
    }
  }
  let changed = false;
  if (!relative && target.host === origin.host) {
    target.protocol = 'https:';
    target.host = publicHost;
    changed = true;
  }
  if (
    target.host === publicHost &&
    rewriteOriginQueryUrls(target, origin, publicHost)
  ) {
    changed = true;
  }
  if (!changed) return;
  response.headers.set(
    'location',
    relative
      ? `${target.pathname}${target.search}${target.hash}`
      : target.toString()
  );
}
