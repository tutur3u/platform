const requestBypass =
  /^(?:authorization|proxy-authorization|cookie|range|if-.+|cache-control|pragma|x-.*(?:auth|token|session|preview|draft).*|cf-access-.+|x-(?:tsr|tanstack|server-fn)(?:-.+)?)$/i;

export function isCacheableRequest(request: Request, url: URL) {
  const accept = request.headers.get('accept');
  return (
    url.protocol === 'https:' &&
    !url.search &&
    url.pathname.length <= 256 &&
    /^(?:\/|\/[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)*)$/.test(
      url.pathname
    ) &&
    !/(?:^|\/)(?:preview|draft|drafts|private|admin|api)(?:\/|$)/.test(
      url.pathname
    ) &&
    (!accept ||
      accept === '*/*' ||
      /(?:^|,\s*)text\/html(?:,|$)/i.test(accept)) &&
    !Array.from(request.headers.keys()).some((name) => requestBypass.test(name))
  );
}

export function isCacheableHtml(response: Response) {
  const { headers } = response;
  const cacheControl = headers.get('cache-control');
  return (
    response.status === 200 &&
    response.body !== null &&
    /^text\/html(?:\s*;|$)/i.test(headers.get('content-type') ?? '') &&
    (cacheControl === null || /^public$/i.test(cacheControl.trim())) &&
    !/\bnonce-/i.test(headers.get('content-security-policy') ?? '') &&
    ![
      'set-cookie',
      'set-cookie2',
      'vary',
      'www-authenticate',
      'content-range',
      'cdn-cache-control',
      'cloudflare-cdn-cache-control',
      'surrogate-control',
      'expires',
      'pragma',
    ].some((name) => headers.has(name))
  );
}
