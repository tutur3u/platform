import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  productionPublicationPolicy,
  productionServingTopology,
} from '../../tuturuuu.ci.ts';
import {
  productionServingTopologyFor,
  servingTopologyRefusal,
  validateProductionServingTopology,
} from './production-serving-topology.ts';
import { readProductionTopology } from './wave1-native-production-topology.mjs';

const profiles = JSON.parse(
  readFileSync(new URL('./wave1-native-profiles.json', import.meta.url))
);

test('every reviewed serving topology belongs to an admitted wave-1 app on its canonical host', () => {
  const entries = validateProductionServingTopology(productionServingTopology);
  for (const [app, entry] of entries) {
    assert.equal(productionPublicationPolicy[app].state, 'admitted', app);
    assert.ok(profiles.apps[app], `${app} must have a wave-1 profile`);
    const host = profiles.apps[app].canonicalHost;
    // Every reviewed Custom Domain and zone route must stay on the app's own canonical host.
    for (const domain of entry.customDomains)
      assert.equal(domain, host, `${app} customDomain`);
    for (const route of entry.routes)
      assert.ok(route.startsWith(`${host}/`), `${app} route: ${route}`);
    assert.ok(
      entry.customDomains.length > 0 || entry.routes.length > 0,
      `${app} must record a Custom Domain or route`
    );
  }
});

test('Calendar, Apps, Finance and Tools record their exact serving topologies; Mail and Drive stay route-free', () => {
  assert.deepEqual(productionServingTopologyFor('calendar'), {
    reason: productionServingTopology.calendar.reason,
    customDomains: ['calendar.tuturuuu.com'],
    routes: [],
  });
  for (const [app, route] of [
    ['apps', 'apps.tuturuuu.com/*'],
    ['finance', 'finance.tuturuuu.com/*'],
    ['tools', 'tools.tuturuuu.com/*'],
  ]) {
    assert.deepEqual(productionServingTopologyFor(app), {
      reason: productionServingTopology[app].reason,
      customDomains: [],
      routes: [route],
    });
  }
  for (const app of ['mail', 'drive'])
    assert.equal(productionServingTopologyFor(app), null, app);
});

test('a reviewed record for an admitted app validates', () => {
  assert.deepEqual(
    validateProductionServingTopology({ calendar: entry() }).get('calendar')
      .customDomains,
    ['calendar.tuturuuu.com']
  );
  assert.deepEqual(
    validateProductionServingTopology({
      apps: {
        reason: 'fixture',
        customDomains: [],
        routes: ['apps.tuturuuu.com/*'],
      },
    }).get('apps').routes,
    ['apps.tuturuuu.com/*']
  );
});

function entry(customDomains = ['calendar.tuturuuu.com']) {
  return { reason: 'fixture', customDomains, routes: [] };
}

test('topology comparison is exact in both directions', () => {
  const allowance = {
    reason: 'fixture',
    customDomains: ['calendar.tuturuuu.com'],
    routes: ['calendar.tuturuuu.com/api/*'],
  };
  const domain = { hostname: 'calendar.tuturuuu.com' };
  const route = { pattern: 'calendar.tuturuuu.com/api/*' };
  assert.equal(servingTopologyRefusal(allowance, [domain], [route]), null);
  assert.match(
    servingTopologyRefusal(allowance, [], [route]),
    /Custom Domains differ/
  );
  assert.match(
    servingTopologyRefusal(
      allowance,
      [domain, { hostname: 'x.tuturuuu.com' }],
      [route]
    ),
    /Custom Domains differ/
  );
  assert.match(
    servingTopologyRefusal(allowance, [domain], []),
    /routes differ/
  );
  assert.equal(servingTopologyRefusal(null, [], []), null);
  assert.match(servingTopologyRefusal(null, [domain], []), /Custom Domain/);
  assert.match(servingTopologyRefusal(null, [], [route]), /route/);
});

for (const [app, host, route] of [
  ['apps', 'apps.tuturuuu.com', 'apps.tuturuuu.com/*'],
  ['finance', 'finance.tuturuuu.com', 'finance.tuturuuu.com/*'],
  ['tools', 'tools.tuturuuu.com', 'tools.tuturuuu.com/*'],
]) {
  test(`${app} reviewed zone route passes on exact match and fails closed on drift`, () => {
    const allowance = productionServingTopologyFor(app);
    assert.ok(allowance, `${app} must have a reviewed topology`);
    assert.equal(
      servingTopologyRefusal(allowance, [], [{ pattern: route }]),
      null
    );
    assert.match(servingTopologyRefusal(allowance, [], []), /routes differ/);
    assert.match(
      servingTopologyRefusal(allowance, [], [{ pattern: `other.${host}/*` }]),
      /routes differ/
    );
    assert.match(
      servingTopologyRefusal(
        allowance,
        [],
        [{ pattern: route }, { pattern: `${host}/extra/*` }]
      ),
      /routes differ/
    );
    assert.match(
      servingTopologyRefusal(
        allowance,
        [{ hostname: host }],
        [{ pattern: route }]
      ),
      /Custom Domains differ/
    );
  });
}

test('readProductionTopology accepts exact legacy zone routes and refuses drift without leaking unlisted names', async () => {
  const accountId = 'a'.repeat(32);
  const zoneId = 'b'.repeat(32);
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
  const runRead = async (app, { domains = [], routes = [], marks = [] }) => {
    const worker = profiles.apps[app].productionWorker;
    const script = `${base}/workers/scripts/${worker}`;
    const result = await readProductionTopology({
      base,
      script,
      profile: { name: worker, accountId },
      servingTopology: productionServingTopologyFor(app),
      provider: async (url) => {
        if (url === `${base}/workers/domains`) return domains;
        if (
          url ===
          `https://api.cloudflare.com/client/v4/zones/${zoneId}/workers/routes`
        )
          return routes;
        if (url === `${script}/subdomain`)
          return { enabled: false, previews_enabled: false };
        throw new Error(`Unexpected provider URL: ${url}`);
      },
      readJson: async (url) => {
        assert.equal(
          url,
          `https://api.cloudflare.com/client/v4/zones?account.id=${accountId}&per_page=100`
        );
        return {
          success: true,
          result: [{ id: zoneId, account: { id: accountId } }],
          result_info: { total_count: 1 },
        };
      },
      mark: (...args) => marks.push(args),
    });
    return { result, marks };
  };

  // Finance passes with its exact zone route even when another Worker holds a Custom Domain.
  const financePass = await runRead('finance', {
    domains: [
      { service: 'tuturuuu-apex-redirect', hostname: 'finance.tuturuuu.com' },
    ],
    routes: [
      {
        id: 'r1',
        pattern: 'finance.tuturuuu.com/*',
        script: 'tuturuuu-finance',
      },
      { id: 'r2', pattern: 'other.tuturuuu.com/*', script: 'other-worker' },
    ],
  });
  assert.deepEqual(financePass.result.domains, []);
  assert.deepEqual(
    financePass.result.routes.map(({ pattern }) => pattern),
    ['finance.tuturuuu.com/*']
  );

  // Apps and Tools pass with their exact zone routes.
  for (const [app, worker, pattern] of [
    ['apps', 'tuturuuu-apps', 'apps.tuturuuu.com/*'],
    ['tools', 'tuturuuu-tools', 'tools.tuturuuu.com/*'],
  ]) {
    const pass = await runRead(app, {
      routes: [{ id: 'r1', pattern, script: worker }],
    });
    assert.deepEqual(pass.result.domains, []);
    assert.deepEqual(
      pass.result.routes.map((entry) => entry.pattern),
      [pattern]
    );
  }

  // An extra unlisted route fails closed and hides the unlisted route name from diagnostics.
  const extraMarks = [];
  const unlistedPattern = 'secret.tuturuuu.com/*';
  await assert.rejects(
    runRead('apps', {
      marks: extraMarks,
      routes: [
        { id: 'r1', pattern: 'apps.tuturuuu.com/*', script: 'tuturuuu-apps' },
        { id: 'r2', pattern: unlistedPattern, script: 'tuturuuu-apps' },
      ],
    }),
    /routes differ/
  );
  const topologyMark = extraMarks.find(
    ([check]) => check === 'Cloudflare Worker serving topology'
  );
  assert.deepEqual(topologyMark, [
    'Cloudflare Worker serving topology',
    'Custom Domains none; routes apps.tuturuuu.com/*',
    'tuturuuu-apps',
    'Custom Domains none; routes apps.tuturuuu.com/*, 1 unlisted',
  ]);
  const unlistedHost = unlistedPattern.slice(0, unlistedPattern.indexOf('/'));
  assert.equal(JSON.stringify(extraMarks).split(unlistedHost).length, 1);

  await assert.rejects(
    runRead('apps', {
      routes: [],
    }),
    /routes differ/
  );

  await assert.rejects(
    runRead('apps', {
      routes: [
        { id: 'r1', pattern: 'wrong.tuturuuu.com/*', script: 'tuturuuu-apps' },
      ],
    }),
    /routes differ/
  );

  await assert.rejects(
    runRead('apps', {
      domains: [{ service: 'tuturuuu-apps', hostname: 'apps.tuturuuu.com' }],
      routes: [
        { id: 'r1', pattern: 'apps.tuturuuu.com/*', script: 'tuturuuu-apps' },
      ],
    }),
    /Custom Domains differ/
  );
});
