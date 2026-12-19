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

// Live inventory shape (18 Dec preimage): the redirect Worker holds the
// finance Custom Domain before and after the move; the zone route moves.
const FINANCE_PRE_FLIP = {
  worker: 'tuturuuu-finance',
  domains: [
    { service: 'tuturuuu-apex-redirect', hostname: 'finance.tuturuuu.com' },
    { service: 'tuturuuu-apex-redirect', hostname: 'mail.tuturuuu.com' },
  ],
  routes: [
    { pattern: 'finance.tuturuuu.com/*', script: 'tuturuuu-finance' },
    { pattern: 'mail.tuturuuu.com/*', script: 'tuturuuu-apex-redirect' },
    {
      pattern: 'finance-staging.tuturuuu.com/*',
      script: 'tuturuuu-finance-vite-staging',
    },
  ],
};
const FINANCE_POST_FLIP = {
  ...structuredClone(FINANCE_PRE_FLIP),
  routes: FINANCE_PRE_FLIP.routes.map((route) =>
    route.pattern === 'finance.tuturuuu.com/*'
      ? { ...route, script: 'tuturuuu-apex-redirect' }
      : { ...route }
  ),
};

function withInventory(base, change) {
  const inventory = structuredClone(base);
  change(inventory);
  return inventory;
}

// Each way the legacy host can be served by something other than the record.
const FOREIGN_LEGACY_ENTRIES = [
  [
    'extra path route on another Worker',
    (i) =>
      i.routes.push({ pattern: 'finance.tuturuuu.com/api/*', script: 'other' }),
    /routes differ/,
  ],
  [
    'route with no script',
    (i) => i.routes.push({ pattern: 'finance.tuturuuu.com/x/*', script: null }),
    /routes differ/,
  ],
  [
    'wildcard route that can serve the host',
    (i) => i.routes.push({ pattern: '*.tuturuuu.com/*', script: 'other' }),
    /routes differ/,
  ],
  [
    'infix wildcard route',
    (i) => i.routes.push({ pattern: 'fin*.tuturuuu.com/*', script: 'other' }),
    /routes differ/,
  ],
  [
    'scheme-prefixed route',
    (i) =>
      i.routes.push({
        pattern: 'https://finance.tuturuuu.com/*',
        script: 'other',
      }),
    /routes differ/,
  ],
  [
    'route with a port',
    (i) =>
      i.routes.push({
        pattern: 'finance.tuturuuu.com:8443/*',
        script: 'other',
      }),
    /routes differ/,
  ],
  [
    'upper-case host route',
    (i) =>
      i.routes.push({ pattern: 'FINANCE.tuturuuu.com/*', script: 'other' }),
    /routes differ/,
  ],
  [
    'malformed route entry',
    (i) => i.routes.push({ script: 'tuturuuu-apex-redirect' }),
    /routes differ/,
  ],
  ['null route entry', (i) => i.routes.push(null), /routes differ/],
  [
    'Custom Domain missing',
    (i) => i.domains.splice(0, 1),
    /Custom Domains differ/,
  ],
  [
    'Custom Domain on a third Worker',
    (i) => {
      i.domains[0].service = 'other';
    },
    /Custom Domains differ/,
  ],
  [
    'malformed Custom Domain entry',
    (i) => i.domains.push({ service: 'tuturuuu-apex-redirect' }),
    /Custom Domains differ/,
  ],
  [
    'null Custom Domain entry',
    (i) => i.domains.push(null),
    /Custom Domains differ/,
  ],
];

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
    ['tools', 'tools.tuturuuu.com/*'],
  ]) {
    assert.deepEqual(productionServingTopologyFor(app), {
      reason: productionServingTopology[app].reason,
      customDomains: [],
      routes: [route],
    });
  }
  assert.deepEqual(productionServingTopologyFor('finance'), {
    reason: productionServingTopology.finance.reason,
    customDomains: [],
    routes: ['finance.tuturuuu.com/*'],
    legacyRedirect: {
      worker: 'tuturuuu-apex-redirect',
      customDomains: ['finance.tuturuuu.com'],
      routes: ['finance.tuturuuu.com/*'],
    },
  });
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
    const inventory = app === 'finance' ? FINANCE_PRE_FLIP : undefined;
    assert.equal(
      servingTopologyRefusal(allowance, [], [{ pattern: route }], inventory),
      null
    );
    assert.match(
      servingTopologyRefusal(allowance, [], []),
      app === 'finance' ? /legacy host inventory was not read/ : /routes differ/
    );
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

test('Finance accepts exactly the pre-flip or the post-flip legacy host topology', () => {
  const allowance = productionServingTopologyFor('finance');
  const preRoutes = [{ pattern: 'finance.tuturuuu.com/*' }];
  assert.equal(
    servingTopologyRefusal(allowance, [], preRoutes, FINANCE_PRE_FLIP),
    null
  );
  assert.equal(
    servingTopologyRefusal(allowance, [], [], FINANCE_POST_FLIP),
    null
  );
  for (const [label, change, message] of FOREIGN_LEGACY_ENTRIES) {
    assert.match(
      servingTopologyRefusal(
        allowance,
        [],
        preRoutes,
        withInventory(FINANCE_PRE_FLIP, change)
      ) ?? 'admitted',
      new RegExp(`^Before the legacy host move: .*${message.source}`),
      `pre-flip: ${label}`
    );
    assert.match(
      servingTopologyRefusal(
        allowance,
        [],
        [],
        withInventory(FINANCE_POST_FLIP, change)
      ) ?? 'admitted',
      new RegExp(
        `^Worker is route-free, but after the legacy host move: .*${message.source}`
      ),
      `post-flip: ${label}`
    );
  }
  // Mixed states: each half of the move alone is neither topology.
  assert.match(
    servingTopologyRefusal(allowance, [], preRoutes, FINANCE_POST_FLIP) ??
      'admitted',
    /Before the legacy host move: the legacy host routes differ/
  );
  assert.match(
    servingTopologyRefusal(allowance, [], [], FINANCE_PRE_FLIP) ?? 'admitted',
    /after the legacy host move: the legacy host routes differ/
  );
  // The redirect route missing after the move, with the old route gone too.
  assert.match(
    servingTopologyRefusal(
      allowance,
      [],
      [],
      withInventory(FINANCE_POST_FLIP, (i) => i.routes.splice(0, 1))
    ) ?? 'admitted',
    /after the legacy host move: the legacy host routes differ/
  );
  // The Worker keeps a partial or different hold.
  assert.match(
    servingTopologyRefusal(
      allowance,
      [{ hostname: 'finance.tuturuuu.com' }],
      [],
      FINANCE_POST_FLIP
    ) ?? 'admitted',
    /Custom Domains differ from its reviewed productionServingTopology/
  );
  assert.match(
    servingTopologyRefusal(
      allowance,
      [],
      [{ pattern: 'finance.tuturuuu.com/api/*' }],
      FINANCE_POST_FLIP
    ) ?? 'admitted',
    /routes differ from its reviewed productionServingTopology/
  );
  // No inventory, no admission, either side.
  assert.match(
    servingTopologyRefusal(allowance, [], preRoutes) ?? 'admitted',
    /Before the legacy host move: the legacy host inventory was not read/
  );
  assert.match(
    servingTopologyRefusal(allowance, [], []) ?? 'admitted',
    /after the legacy host move: the legacy host inventory was not read/
  );
});

test('a record without legacyRedirect never admits a route-free Worker or reads the inventory', () => {
  for (const app of ['apps', 'tools', 'calendar']) {
    assert.match(
      servingTopologyRefusal(
        productionServingTopologyFor(app),
        [],
        [],
        FINANCE_POST_FLIP
      ) ?? 'admitted',
      /differ from its reviewed productionServingTopology/,
      app
    );
  }
  assert.equal(
    servingTopologyRefusal(
      productionServingTopologyFor('apps'),
      [],
      [{ pattern: 'apps.tuturuuu.com/*' }],
      withInventory(FINANCE_PRE_FLIP, (i) => i.routes.push(null))
    ),
    null
  );
});

test('legacyRedirect records validate strictly', () => {
  const record = (legacyRedirect) => ({
    finance: {
      reason: 'fixture',
      customDomains: [],
      routes: ['finance.tuturuuu.com/*'],
      legacyRedirect,
    },
  });
  const valid = {
    worker: 'tuturuuu-apex-redirect',
    customDomains: ['finance.tuturuuu.com'],
    routes: ['finance.tuturuuu.com/*'],
  };
  assert.deepEqual(
    validateProductionServingTopology(record(valid)).get('finance')
      .legacyRedirect,
    valid
  );
  for (const [label, legacyRedirect, message] of [
    ['missing', undefined, /Malformed serving topology legacyRedirect/],
    ['extra key', { ...valid, extra: true }, /Malformed/],
    ['bad worker', { ...valid, worker: 'Bad Worker' }, /Malformed/],
    [
      'no routes',
      { ...valid, routes: [] },
      /Empty serving topology legacyRedirect/,
    ],
    [
      'wildcard route',
      { ...valid, routes: ['*.tuturuuu.com/*'] },
      /Invalid serving topology finance legacyRedirect routes/,
    ],
    [
      'another host',
      { ...valid, routes: ['finance.tuturuuu.com/*', 'mail.tuturuuu.com/*'] },
      /legacyRedirect hosts differ/,
    ],
    [
      'another domain',
      { ...valid, customDomains: ['mail.tuturuuu.com'] },
      /legacyRedirect hosts differ/,
    ],
    [
      'duplicate route',
      {
        ...valid,
        routes: ['finance.tuturuuu.com/*', 'finance.tuturuuu.com/*'],
      },
      /Invalid serving topology finance legacyRedirect routes/,
    ],
  ])
    assert.throws(
      () => validateProductionServingTopology(record(legacyRedirect)),
      message,
      label
    );
});

test('readProductionTopology reads the inventory for both Finance topologies and logs only reviewed names', async () => {
  const accountId = 'a'.repeat(32);
  const zoneId = 'b'.repeat(32);
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;
  const script = `${base}/workers/scripts/tuturuuu-finance`;
  const read = (inventory, marks = []) =>
    readProductionTopology({
      base,
      script,
      profile: { name: 'tuturuuu-finance', accountId },
      servingTopology: productionServingTopologyFor('finance'),
      provider: async (url) => {
        if (url === `${base}/workers/domains`) return inventory.domains;
        if (
          url ===
          `https://api.cloudflare.com/client/v4/zones/${zoneId}/workers/routes`
        )
          return inventory.routes;
        if (url === `${script}/subdomain`)
          return { enabled: false, previews_enabled: false };
        throw new Error(`Unexpected provider URL: ${url}`);
      },
      readJson: async () => ({
        success: true,
        result: [{ id: zoneId, account: { id: accountId } }],
        result_info: { total_count: 1 },
      }),
      mark: (...args) => marks.push(args),
    });
  const legacyMark = (marks) =>
    marks.find(([check]) => check === 'Cloudflare legacy host topology');

  const preMarks = [];
  const pre = await read(FINANCE_PRE_FLIP, preMarks);
  assert.deepEqual(
    pre.routes.map(({ pattern }) => pattern),
    ['finance.tuturuuu.com/*']
  );
  assert.deepEqual(legacyMark(preMarks), [
    'Cloudflare legacy host topology',
    'before the move: Custom Domains on tuturuuu-apex-redirect, routes on tuturuuu-finance: Custom Domains finance.tuturuuu.com; routes finance.tuturuuu.com/*',
    'tuturuuu-finance',
    'Custom Domains finance.tuturuuu.com; routes finance.tuturuuu.com/*',
  ]);

  const postMarks = [];
  const post = await read(FINANCE_POST_FLIP, postMarks);
  assert.deepEqual(post.domains, []);
  assert.deepEqual(post.routes, []);
  assert.deepEqual(legacyMark(postMarks), [
    'Cloudflare legacy host topology',
    'after the move, on tuturuuu-apex-redirect: Custom Domains finance.tuturuuu.com; routes finance.tuturuuu.com/*',
    'tuturuuu-finance',
    'Custom Domains finance.tuturuuu.com; routes finance.tuturuuu.com/*',
  ]);

  const secretMarks = [];
  await assert.rejects(
    read(
      withInventory(FINANCE_POST_FLIP, (i) =>
        i.routes.push({
          pattern: 'fin*.tuturuuu.com/*',
          script: 'other-worker',
        })
      ),
      secretMarks
    ),
    /legacy host routes differ/
  );
  assert.equal(
    legacyMark(secretMarks)[3],
    'Custom Domains finance.tuturuuu.com; routes finance.tuturuuu.com/*, 1 unlisted'
  );
  assert.equal(JSON.stringify(secretMarks).includes('fin*'), false);
  await assert.rejects(
    read(withInventory(FINANCE_PRE_FLIP, (i) => i.domains.splice(0, 1))),
    /Before the legacy host move: the legacy host Custom Domains differ/
  );
});
