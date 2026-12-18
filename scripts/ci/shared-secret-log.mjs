// One log line per provider call of the shared-secret tooling. A line is built
// from a fixed vocabulary: the Worker name, the operation, the HTTP status and
// the duration. It never carries a URL, header, body or error text, so neither
// a value nor a provider answer that echoes one can reach the log.

const WORKER = /^tuturuuu-[a-z0-9-]{1,62}$/u;

const OPERATIONS = [
  ['PUT', /\/scripts\/[^/]+\/secrets$/u, 'secret-write'],
  ['GET', /\/scripts\/[^/]+\/secrets$/u, 'secret-list'],
  ['GET', /\/scripts\/[^/]+\/settings$/u, 'settings'],
  ['GET', /\/scripts\/[^/]+\/deployments$/u, 'deployments'],
  ['GET', /\/scripts\/[^/]+\/versions$/u, 'version-list'],
  ['GET', /\/scripts\/[^/]+\/versions\/[^/]+$/u, 'version'],
  ['GET', /\/scripts\/[^/]+\/subdomain$/u, 'subdomain'],
  ['GET', /\/workers\/domains$/u, 'custom-domains'],
  ['GET', /\/api\/build-info$/u, 'build-info'],
];

/** The Worker and operation of a call; anything unrecognized is not quoted. */
export function describeCall(url, method = 'GET') {
  const { pathname, searchParams } = new URL(String(url));
  const named =
    pathname.match(/\/scripts\/([^/]+)(?:\/|$)/u)?.[1] ??
    searchParams.get('service') ??
    '';
  return {
    worker: WORKER.test(named) ? named : '-',
    operation:
      OPERATIONS.find(
        ([verb, path]) => verb === method && path.test(pathname)
      )?.[2] ?? 'other',
  };
}

/** `fetchImpl` that logs each call once it settles, failed calls included. */
export function loggedFetch(fetchImpl, log, now = Date.now) {
  return async (url, init = {}) => {
    const { worker, operation } = describeCall(url, init.method);
    const started = now();
    let status = 'no-response';
    try {
      const response = await fetchImpl(url, init);
      if (Number.isSafeInteger(response?.status)) status = response.status;
      return response;
    } finally {
      log(`call ${worker} ${operation} ${status} ${now() - started}ms`);
    }
  };
}
