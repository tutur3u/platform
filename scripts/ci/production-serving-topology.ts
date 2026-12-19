import {
  productionPublicationPolicy,
  productionServingTopology,
} from '../../tuturuuu.ci.ts';

// A reviewed record of the Custom Domains and zone routes that already serve
// an admitted wave-1 Worker. The wave-1 production publisher requires the
// Worker's observed topology to equal this record before and after its
// upload; an app without a record must stay route-free.
//
// `legacyRedirect` admits exactly one other topology: the legacy host moved
// to the redirect Worker. The app Worker is then route-free, and every Custom
// Domain and route that can serve the legacy host belongs to `worker` and
// equals the record. Anything between or beside the two is refused.
export type LegacyRedirectTopology = {
  worker: string;
  customDomains: readonly string[];
  routes: readonly string[];
};
export type ServingTopologyEntry = {
  reason: string;
  customDomains: readonly string[];
  routes: readonly string[];
  legacyRedirect?: LegacyRedirectTopology;
};
export type ProductionServingTopology = Record<string, ServingTopologyEntry>;

const hostname = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const routePattern = /^(?:\*\.)?(?:[a-z0-9-]+\.)+[a-z]{2,}\/[\w./*-]*$/;
const workerName = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host part of a zone route pattern, lowercased, without scheme or port. */
function routeHost(pattern: string): string {
  const bare = pattern.replace(/^[a-z][a-z0-9+.-]*:\/\//iu, '');
  const slash = bare.indexOf('/');
  return (slash === -1 ? bare : bare.slice(0, slash))
    .replace(/:\d*$/u, '')
    .toLowerCase();
}

function topologyHosts(entry: {
  customDomains: readonly string[];
  routes: readonly string[];
}): string[] {
  return [
    ...new Set([...entry.customDomains, ...entry.routes.map(routeHost)]),
  ].sort();
}

function validateLegacyRedirect(
  app: string,
  value: unknown,
  hosts: readonly string[]
): LegacyRedirectTopology {
  if (
    !isRecord(value) ||
    Object.keys(value).sort().join() !== 'customDomains,routes,worker' ||
    typeof value.worker !== 'string' ||
    !workerName.test(value.worker)
  ) {
    throw new Error(`Malformed serving topology legacyRedirect: ${app}`);
  }
  const customDomains = sortedUnique(
    value.customDomains,
    hostname,
    `${app} legacyRedirect customDomains`
  );
  const routes = sortedUnique(
    value.routes,
    routePattern,
    `${app} legacyRedirect routes`
  );
  if (routes.some((route) => route.startsWith('*'))) {
    throw new Error(`Invalid serving topology ${app} legacyRedirect routes`);
  }
  if (!routes.length) {
    throw new Error(`Empty serving topology legacyRedirect: ${app}`);
  }
  // The redirect serves exactly the legacy hosts the app Worker served.
  if (
    JSON.stringify(topologyHosts({ customDomains, routes })) !==
    JSON.stringify(hosts)
  ) {
    throw new Error(`Serving topology legacyRedirect hosts differ: ${app}`);
  }
  return { worker: value.worker, customDomains, routes };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortedUnique(
  value: unknown,
  pattern: RegExp,
  label: string
): string[] {
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== 'string' || !pattern.test(entry)) ||
    new Set(value).size !== value.length
  ) {
    throw new Error(`Invalid serving topology ${label}`);
  }
  return [...value].sort();
}

export function validateProductionServingTopology(
  topology: unknown,
  policy: Record<string, { state: string }> = productionPublicationPolicy
): Map<string, ServingTopologyEntry> {
  if (!isRecord(topology)) throw new Error('Expected serving topology records');
  const entries = new Map<string, ServingTopologyEntry>();
  for (const [app, entry] of Object.entries(topology)) {
    if (policy[app]?.state !== 'admitted') {
      throw new Error(`Serving topology needs an admitted app: ${app}`);
    }
    if (
      !isRecord(entry) ||
      ![
        'customDomains,reason,routes',
        'customDomains,legacyRedirect,reason,routes',
      ].includes(Object.keys(entry).sort().join()) ||
      typeof entry.reason !== 'string' ||
      !entry.reason.trim() ||
      /[\r\n]/.test(entry.reason)
    ) {
      throw new Error(`Malformed serving topology record: ${app}`);
    }
    const customDomains = sortedUnique(
      entry.customDomains,
      hostname,
      `${app} customDomains`
    );
    const routes = sortedUnique(entry.routes, routePattern, `${app} routes`);
    if (!customDomains.length && !routes.length) {
      throw new Error(`Empty serving topology record: ${app}`);
    }
    entries.set(app, {
      reason: entry.reason,
      customDomains,
      routes,
      ...(Object.hasOwn(entry, 'legacyRedirect')
        ? {
            legacyRedirect: validateLegacyRedirect(
              app,
              entry.legacyRedirect,
              topologyHosts({ customDomains, routes })
            ),
          }
        : {}),
    });
  }
  return entries;
}

/** The reviewed serving topology for an app, or null when it must be route-free. */
export function productionServingTopologyFor(
  app: string
): ServingTopologyEntry | null {
  return (
    validateProductionServingTopology(productionServingTopology).get(app) ??
    null
  );
}

type ObservedDomain = { hostname?: unknown; service?: unknown };
type ObservedRoute = { pattern?: unknown; script?: unknown };

/**
 * The account-wide Custom Domain and zone route inventory the Worker's own
 * entries were filtered from, and the Worker's name. Only records with
 * `legacyRedirect` read it.
 */
export type ServingInventory = {
  worker: string;
  domains: readonly unknown[];
  routes: readonly unknown[];
};

/** Whether a zone route pattern can match any of the hosts. */
function routeCanServe(pattern: unknown, hosts: readonly string[]): boolean {
  if (typeof pattern !== 'string') return true;
  const host = routeHost(pattern);
  if (!host.includes('*')) return hosts.includes(host);
  const matcher = new RegExp(
    `^${host
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`
  );
  return hosts.some((name) => matcher.test(name));
}

/**
 * The inventory entries that can serve the record's legacy hosts. A
 * malformed entry always counts, so it can only cause a refusal.
 */
export function legacyHostInventory(
  allowance: ServingTopologyEntry,
  inventory: ServingInventory
): { domains: ObservedDomain[]; routes: ObservedRoute[] } {
  const hosts = topologyHosts(allowance);
  const domains = inventory.domains
    .map((entry) => (isRecord(entry) ? entry : {}))
    .filter(
      ({ hostname: name }) =>
        typeof name !== 'string' || hosts.includes(name.toLowerCase())
    );
  const routes = inventory.routes
    .map((entry) => (isRecord(entry) ? entry : {}))
    .filter(({ pattern }) => routeCanServe(pattern, hosts));
  return { domains, routes };
}

function sameNames(values: readonly unknown[], expected: readonly string[]) {
  return JSON.stringify([...values].sort()) === JSON.stringify(expected);
}

function legacyHostRefusal(
  allowance: ServingTopologyEntry,
  redirect: LegacyRedirectTopology,
  inventory: ServingInventory | undefined,
  routeWorker: string | undefined,
  routes: readonly string[],
  phase: string
): string | null {
  if (!inventory || !routeWorker)
    return `${phase}: the legacy host inventory was not read`;
  const observed = legacyHostInventory(allowance, inventory);
  if (
    observed.domains.some(({ service }) => service !== redirect.worker) ||
    !sameNames(
      observed.domains.map(({ hostname: name }) => name),
      redirect.customDomains
    )
  )
    return `${phase}: the legacy host Custom Domains differ from its reviewed legacyRedirect`;
  if (
    observed.routes.some(({ script }) => script !== routeWorker) ||
    !sameNames(
      observed.routes.map(({ pattern }) => pattern),
      routes
    )
  )
    return `${phase}: the legacy host routes differ from its reviewed topology`;
  return null;
}

/**
 * Compares the Worker's observed Custom Domains and routes with its reviewed
 * record. A record with `legacyRedirect` admits exactly two topologies of its
 * legacy hosts, both read from the account inventory: before the move, the
 * Worker holds the recorded routes and the redirect Worker the recorded
 * Custom Domains; after it, the Worker is route-free and the redirect Worker
 * holds the recorded routes and Custom Domains. Any other Custom Domain or
 * route that can serve those hosts refuses. Returns a refusal message, or
 * null when the topology is admitted.
 */
export function servingTopologyRefusal(
  allowance: ServingTopologyEntry | null,
  domains: readonly ObservedDomain[],
  routes: readonly ObservedRoute[],
  inventory?: ServingInventory
): string | null {
  if (!allowance) {
    if (domains.length)
      return 'Worker already has a Custom Domain; record a reviewed productionServingTopology entry or use the release owner';
    if (routes.length)
      return 'Worker already has a route; record a reviewed productionServingTopology entry or use the release owner';
    return null;
  }
  const observedDomains = domains.map(({ hostname: name }) => name).sort();
  const observedRoutes = routes.map(({ pattern }) => pattern).sort();
  let refusal: string | null = null;
  if (
    JSON.stringify(observedDomains) !== JSON.stringify(allowance.customDomains)
  )
    refusal =
      'Worker Custom Domains differ from its reviewed productionServingTopology';
  else if (JSON.stringify(observedRoutes) !== JSON.stringify(allowance.routes))
    refusal =
      'Worker routes differ from its reviewed productionServingTopology';
  const redirect = allowance.legacyRedirect;
  if (!redirect) return refusal;
  if (refusal === null)
    return legacyHostRefusal(
      allowance,
      redirect,
      inventory,
      inventory?.worker,
      allowance.routes,
      'Before the legacy host move'
    );
  if (domains.length || routes.length) return refusal;
  return legacyHostRefusal(
    allowance,
    redirect,
    inventory,
    redirect.worker,
    redirect.routes,
    'Worker is route-free, but after the legacy host move'
  );
}
