import assert from 'node:assert/strict';
import {
  legacyHostInventory,
  servingTopologyRefusal,
} from './production-serving-topology.ts';
import { ABUSE_GUARD_SERVICE_BINDING } from './wave1-source-admissions.mjs';

export function assertRouteFree(config, mark = () => {}) {
  // The shared abuse guard is the only admitted service binding.
  const services = Object.hasOwn(config, 'services') ? ['services'] : [];
  if (services.length) {
    mark(
      'sealed Worker service bindings',
      'only the admitted service binding',
      ABUSE_GUARD_SERVICE_BINDING.binding
    );
    assert.deepEqual(
      config.services,
      [ABUSE_GUARD_SERVICE_BINDING],
      'Unadmitted production service binding'
    );
  }
  mark('sealed Worker source map publishing', 'disabled');
  assert.equal(
    config.upload_source_maps,
    false,
    'Source map uploads must be disabled'
  );
  mark('sealed Worker configuration keys', 'only admitted configuration keys');
  assert.deepEqual(
    Object.keys(config).sort(),
    [
      'name',
      'account_id',
      'main',
      'no_bundle',
      'upload_source_maps',
      'compatibility_date',
      'compatibility_flags',
      'rules',
      'assets',
      'workers_dev',
      'preview_urls',
      'routes',
      'secrets',
      'vars',
      'observability',
      ...services,
    ].sort(),
    'Unexpected production configuration keys'
  );
  mark('sealed Worker routes', 'no routes or Custom Domains');
  assert.deepEqual(
    config.routes,
    [],
    'Production upload must have no routes or Custom Domains'
  );
  mark('sealed Worker workers.dev serving', 'disabled');
  assert.equal(config.workers_dev, false);
  mark('sealed Worker preview URLs', 'disabled');
  assert.equal(config.preview_urls, false);
  mark('sealed Worker bundling', 'disabled');
  assert.equal(config.no_bundle, true);
}

// Only route and domain names reviewed in the release configuration are
// emitted. Other provider names contribute to counts and stay out of logs.
function topologyDescription(topology, reviewed = topology) {
  const describe = (names, known) => {
    const admitted = names.filter((name) => known.includes(name));
    const unlisted = names.length - admitted.length;
    return (
      [...admitted, ...(unlisted ? [`${unlisted} unlisted`] : [])].join(', ') ||
      'none'
    );
  };
  const domains = describe(
    topology?.customDomains ?? [],
    reviewed?.customDomains ?? []
  );
  const routes = describe(topology?.routes ?? [], reviewed?.routes ?? []);
  return `Custom Domains ${domains}; routes ${routes}`;
}

export async function readProductionTopology({
  base,
  script,
  profile: p,
  servingTopology,
  provider,
  readJson,
  mark,
}) {
  const allDomains = await provider(`${base}/workers/domains`);
  mark(
    'Cloudflare Workers Custom Domains inventory shape',
    'array with fewer than 100 entries'
  );
  assert.ok(
    Array.isArray(allDomains) && allDomains.length < 100,
    'Unbounded domain inventory'
  );
  const domains = allDomains.filter((domain) => domain.service === p.name);
  const zoneResponse = await readJson(
    `https://api.cloudflare.com/client/v4/zones?account.id=${p.accountId}&per_page=100`
  );
  mark(
    'Cloudflare zone inventory shape',
    'successful, complete zone list with fewer than 100 entries'
  );
  assert.equal(zoneResponse.success, true);
  const zones = zoneResponse.result;
  assert.ok(
    Array.isArray(zones) &&
      zones.length < 100 &&
      zoneResponse.result_info?.total_count === zones.length,
    'Incomplete account zone inventory'
  );
  const routes = [];
  const inventoryRoutes = [];
  for (const [index, zone] of zones.entries()) {
    const target = `${p.name} (zone ${index + 1} of ${zones.length})`;
    mark(
      'Cloudflare zone inventory identity',
      'zone ID and matching account',
      target
    );
    assert.match(zone.id ?? '', /^[a-f0-9]{32}$/);
    assert.equal(
      zone.account?.id,
      p.accountId,
      'Unexpected account in zone inventory'
    );
    mark('Cloudflare Workers zone routes', 'complete route inventory', target);
    const entries = await provider(
      `https://api.cloudflare.com/client/v4/zones/${zone.id}/workers/routes`
    );
    mark(
      'Cloudflare Workers zone routes inventory shape',
      'array with fewer than 100 entries',
      target
    );
    assert.ok(
      Array.isArray(entries) && entries.length < 100,
      'Unbounded route inventory'
    );
    inventoryRoutes.push(...entries);
    routes.push(
      ...entries
        .filter((route) => route.script === p.name)
        .map((route) => ({ zoneId: zone.id, ...route }))
    );
  }
  // Route-free unless tuturuuu.ci.ts records the reviewed serving topology;
  // either way the caller asserts the upload leaves it unchanged.
  mark(
    'Cloudflare Worker serving topology',
    topologyDescription(servingTopology),
    p.name,
    topologyDescription(
      {
        customDomains: domains.map(({ hostname }) => hostname),
        routes: routes.map(({ pattern }) => pattern),
      },
      servingTopology
    )
  );
  const inventory = {
    worker: p.name,
    domains: allDomains,
    routes: inventoryRoutes,
  };
  if (servingTopology?.legacyRedirect) {
    // Every Custom Domain and route that can serve the legacy hosts, from any
    // Worker; only reviewed names are logged.
    const redirect = servingTopology.legacyRedirect;
    const legacy = legacyHostInventory(servingTopology, inventory);
    const moved = !domains.length && !routes.length;
    mark(
      'Cloudflare legacy host topology',
      moved
        ? `after the move, on ${redirect.worker}: ${topologyDescription(redirect)}`
        : `before the move: Custom Domains on ${redirect.worker}, routes on ${p.name}: ${topologyDescription({ customDomains: redirect.customDomains, routes: servingTopology.routes })}`,
      p.name,
      topologyDescription(
        {
          customDomains: legacy.domains.map(({ hostname }) => hostname),
          routes: legacy.routes.map(({ pattern }) => pattern),
        },
        redirect
      )
    );
  }
  const refusal = servingTopologyRefusal(
    servingTopology,
    domains,
    routes,
    inventory
  );
  assert.equal(refusal, null, refusal ?? undefined);
  const serving = await provider(`${script}/subdomain`);
  mark('Cloudflare workers.dev serving', 'disabled');
  assert.equal(serving.enabled, false, 'workers.dev serving must be disabled');
  mark('Cloudflare preview serving', 'disabled');
  assert.equal(
    serving.previews_enabled,
    false,
    'Preview serving must be disabled'
  );
  return { domains, routes, serving };
}
