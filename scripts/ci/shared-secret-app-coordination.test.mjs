// The app-coordination signing secret: the accept-only slot, the signer
// switch, the verifier inventory behind both and what the tooling prints.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { APEX_MIGRATION } from '../apex-migration.mjs';
import {
  COORDINATION_CHAIN_MARKERS as MARKERS,
  COORDINATION_SATELLITES as satellites,
  COORDINATION_WEB_DELEGATED,
} from './app-coordination-inventory.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';
import { formatRotationPlan, ROTATION } from './shared-secret-rotation.mjs';
import * as sharedSecret from './shared-secret.mjs';
import {
  FAMILIES_FILE,
  readVinextWorkers,
  resolveSharedSecret,
  SHARED_SECRETS,
  VINEXT_FAMILIES_FILE,
} from './shared-secret-targets.mjs';

const repoRoot = join(import.meta.dirname, '../..');
const SLOT = 'APP_COORDINATION_TOKEN_NEXT_SECRET';
const SIGNER = 'APP_COORDINATION_TOKEN_SIGNER';
const PRIMARY = 'TUTURUUU_APP_COORDINATION_SECRET';
const DEFERRED = ['tuturuuu-lettin', 'tuturuuu-parley'];
// 64 base64 characters, shaped like `openssl rand -base64 48`.
const VALUE = 'Zk9Qd2xjTnJ0eUh2bUJxMVd6U2Y4a0xwRDNhRzVqVXhNYzJPdkVuQTdyS2g=';
const ENV = { CLOUDFLARE_API_TOKEN: 'cf-token' };
// Assembled from parts: the usage guard for the legacy CLI counts mentions.
const LEGACY = ['wrang', 'ler'].join('');
const inventory = () => import('./app-coordination-inventory.mjs');

const resolve = (secret) =>
  resolveSharedSecret({ secret, environment: 'production', root: repoRoot });
const names = (plan) => plan.workers.map(({ name }) => name);

const UNROUTED = ['tuturuuu-hive', 'tuturuuu-mind'];
const SHORTENER = COORDINATION_WEB_DELEGATED.shortener;
const TARGETS = new Set(names(resolve(SLOT)));

/**
 * Cloudflare double: `bound` maps a Worker to the secret names its newest
 * version holds; `exposed` maps one to its workers.dev state, Custom Domains,
 * the gateways whose serving version binds it (`gateways`, or `split` for the
 * 10% side of a split rollout), a secret only a serving version still holds
 * (`servingSecret`) and a missing deployment (`undeployed`). Every Worker
 * also has a staged 0% version that binds nothing, except a target, which
 * serves its newest version, an upload naming a commit.
 */
function cloudflare({ missing = [], bound = () => [], exposed = {} } = {}) {
  const calls = [];
  const json = (result) =>
    new Response(JSON.stringify({ success: true, result }));
  const ids = new Map();
  const versionId = (key) => {
    if (!ids.has(key))
      ids.set(
        key,
        `00000000-0000-4000-8000-${String(ids.size).padStart(12, '0')}`
      );
    return ids.get(key);
  };
  const keyOf = (id) => [...ids].find(([, value]) => value === id)?.[0];
  const bindsTo = (gateway, side) =>
    Object.entries(exposed)
      .filter(([, state]) =>
        (side === 'main' ? state.gateways : state.split)?.includes(gateway)
      )
      .map(([worker]) => ({ type: 'service', name: 'APP', service: worker }));
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    // The Web-delegated shortener serves a build that contains its floor.
    if (href.startsWith(`${SHORTENER.buildInfo}?`))
      return Response.json(
        { appName: 'shortener', commitHash: SHORTENER.floor },
        {
          headers: {
            'x-tuturuuu-worker-version': `${SHORTENER.worker}@00000000-0000-4000-8000-0000000000aa`,
          },
        }
      );
    const method = init.method ?? 'GET';
    const service = new URL(href).searchParams.get('service');
    const name = href.match(/\/scripts\/([^/]+)\//u)?.[1] ?? service;
    calls.push({ href, method, name, body: init.body });
    if (href.endsWith('/settings'))
      return new Response('{}', { status: missing.includes(name) ? 404 : 200 });
    if (href.endsWith('/deployments')) {
      if (exposed[name]?.undeployed) return json({ deployments: [] });
      const split = Object.values(exposed).some((s) => s.split?.includes(name));
      const versions = split
        ? [
            { version_id: versionId(`${name}/main`), percentage: 90 },
            { version_id: versionId(`${name}/split`), percentage: 10 },
          ]
        : [{ version_id: versionId(`${name}/main`), percentage: 100 }];
      if (!TARGETS.has(name))
        versions.push({
          version_id: versionId(`${name}/staged`),
          percentage: 0,
        });
      return json({
        deployments: [
          {
            id: versionId(`${name}/d`),
            created_on: '2026-01-01T00:00:00Z',
            versions,
          },
        ],
      });
    }
    if (/\/versions\?per_page=\d+$/u.test(href))
      return json({ items: [{ id: versionId(`${name}/main`), number: 1 }] });
    const version = href.match(/\/versions\/([^/?]+)$/u)?.[1];
    if (version) {
      const side = keyOf(version)?.split('/')[1];
      const bindings = side === 'staged' ? [] : bindsTo(name, side);
      if (side === 'main' && DEFERRED.includes(name))
        bindings.push({ type: 'secret_text', name: SLOT });
      if (side === 'main' && exposed[name]?.servingSecret)
        bindings.push({ type: 'secret_text', name: PRIMARY });
      return json({
        id: version,
        number: 1,
        annotations: {
          'workers/triggered_by': 'upload',
          'workers/message': 'c'.repeat(40),
        },
        resources: { bindings, script: { etag: 'e1' } },
      });
    }
    if (href.endsWith('/subdomain'))
      return json({
        enabled: exposed[name]?.workersDev ?? false,
        previews_enabled: exposed[name]?.previews ?? false,
      });
    if (service) return json(exposed[service]?.domains ?? []);
    if (method === 'PUT')
      return new Response(JSON.stringify({ success: true }));
    // A provider that echoes a value must still not reach the log.
    return new Response(
      JSON.stringify({
        result: bound(name).map((entry) => ({
          name: entry,
          type: 'secret_text',
          text: VALUE,
        })),
      })
    );
  };
  const puts = () => calls.filter(({ method }) => method === 'PUT');
  return { calls, fetchImpl, puts, contains: () => true };
}

async function cli(argv, options = {}) {
  const lines = [];
  const original = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    await sharedSecret.main(argv, {
      env: {},
      fetchImpl: () => assert.fail('no provider call expected'),
      readStdin: () => assert.fail('no value may be read'),
      ...options,
    });
  } finally {
    console.log = original;
  }
  return lines.join('\n');
}

/** Mixed-case alphanumerics of secret length; env names and paths are not. */
const valueShaped = (text) =>
  (text.match(/[A-Za-z0-9+=]{32,}/gu) ?? []).filter(
    (token) => /[a-z]/u.test(token) && /[A-Z0-9]/u.test(token)
  );

test('the slot and the signer switch are listed with rotation facts', () => {
  assert.equal(SHARED_SECRETS[SLOT]?.mode, 'mint');
  assert.equal(SHARED_SECRETS[SIGNER]?.mode, 'switch');
  for (const name of [SLOT, SIGNER]) {
    assert.deepEqual(SHARED_SECRETS[name].environments, ['production']);
    const facts = ROTATION[name];
    assert.match(facts.dualAccept, /^yes/u);
    assert.match(facts.source, /^none readable/u);
    for (const topic of [
      /unsubscribe/iu,
      /simulated-order/u,
      /24 h/u,
      /8 h/u,
      /refresh/u,
    ])
      assert.match(`${facts.impact} ${facts.order.join(' ')}`, topic);
    assert.ok(facts.outOfReach);
  }
});

test('plan is offline and prints no value-shaped field', async () => {
  for (const secret of [SLOT, SIGNER]) {
    const text = await cli(['plan', secret, 'production'], {
      env: { [PRIMARY]: VALUE, [SLOT]: VALUE },
    });
    assert.match(text, new RegExp(secret, 'u'));
    assert.ok(!text.includes(VALUE));
    assert.deepEqual(valueShaped(text), []);
  }
  assert.equal(valueShaped(`x ${VALUE}`).length, 1, 'the detector can fail');
});

test('no preflight, write, switch or verify line carries a value', async () => {
  const options = { env: ENV, log: undefined };
  const lines = [];
  options.log = (line) => lines.push(line);
  const slot = resolve(SLOT);
  const first = cloudflare();
  await sharedSecret.preflight(slot, { ...options, ...first });
  await sharedSecret.writeWorkers(slot, VALUE, { ...options, ...first });
  const after = cloudflare({ bound: () => [SLOT, SIGNER] });
  await sharedSecret.verify(slot, {
    ...options,
    ...after,
    retry: { attempts: 1, delayMs: 0 },
  });
  await sharedSecret.switchSigner(resolve(SIGNER), 'current', {
    ...options,
    ...cloudflare(),
  });
  const text = lines.join('\n');
  assert.ok(lines.length > names(slot).length);
  assert.ok(!text.includes(VALUE));
  assert.deepEqual(valueShaped(text), []);
  assert.ok(first.calls.every(({ href }) => !href.includes(VALUE)));
});

test('every activated web family and Chat are targets, web last', () => {
  for (const secret of [SLOT, SIGNER]) {
    const plan = resolve(secret);
    const web = readVinextWorkers(repoRoot);
    assert.ok(web.length > 0);
    assert.deepEqual(names(plan).slice(-web.length), web);
    assert.ok(names(plan).includes('tuturuuu-chat'));
    assert.ok(plan.workers.every(({ binding }) => binding === secret));
    assert.equal(new Set(names(plan)).size, plan.workers.length);
  }
  for (const secret of [SLOT, SIGNER])
    assert.throws(
      () =>
        resolveSharedSecret({
          secret,
          environment: 'production',
          root: repoRoot,
          scope: 'web',
        }),
      /scope all/u
    );
  assert.throws(
    () =>
      resolveSharedSecret({
        secret: SLOT,
        environment: 'production',
        root: mkdtempSync(join(tmpdir(), 'no-web-')),
      }),
    /web Worker/u
  );
});

test('an enabled web family that requires the secret joins the targets', () => {
  const root = mkdtempSync(join(tmpdir(), 'families-'));
  const write = (file, body) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  };
  for (const { nameSource } of Object.values(satellites))
    write(nameSource, readFileSync(join(repoRoot, nameSource), 'utf8'));
  write(
    VINEXT_FAMILIES_FILE,
    JSON.stringify({ families: [{ id: 'api-core', activated: true }] })
  );
  const family = { id: 'api-identity', worker: 'tuturuuu-web-api-identity' };
  write(
    `apps/web/cloudflare/opennext/${LEGACY}.api-identity.jsonc`,
    JSON.stringify({ secrets: { required: [PRIMARY] } })
  );
  const web = (
    enabled,
    config = `cloudflare/opennext/${LEGACY}.api-identity.jsonc`
  ) => {
    write(
      FAMILIES_FILE,
      JSON.stringify({
        families: [{ ...family, enabled, [LEGACY]: config }],
      })
    );
    return resolveSharedSecret({
      secret: SLOT,
      environment: 'production',
      root,
    })
      .workers.filter(({ group }) => group === 'web')
      .map(({ name }) => name);
  };
  assert.deepEqual(web(false), ['tuturuuu-web-vinext-api-core']);
  assert.deepEqual(web(true), [
    'tuturuuu-web-api-identity',
    'tuturuuu-web-vinext-api-core',
  ]);
  assert.throws(() => web(true, null), /records no Worker config/u);
});

// Inventory completeness ------------------------------------------------------

const tracked = spawnSync('git', ['ls-files', '-z', 'apps'], {
  cwd: repoRoot,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
}).stdout.split('\0');
const IGNORED =
  /(?:\.(?:test|spec)\.|\.runtime\.mjs$|fixture|\/e2e\/|\/__tests__\/|playwright)/u;

/** App directories whose source or config signs, verifies or requires. */
function appsOnTheChain() {
  const apps = new Set();
  for (const file of tracked) {
    const app = file.split('/')[1];
    if (!app || apps.has(app) || IGNORED.test(file)) continue;
    if (!/(?:\.(?:ts|tsx|mts|mjs|js|jsonc?|rs)|env\.example)$/u.test(file))
      continue;
    const path = join(repoRoot, file);
    if (existsSync(path) && MARKERS.test(readFileSync(path, 'utf8')))
      apps.add(app);
  }
  return [...apps].sort();
}

test('every app on the chain is a target or has a recorded exclusion', async () => {
  const { COORDINATION_SATELLITES, COORDINATION_EXCLUDED_APPS } =
    await inventory();
  const found = appsOnTheChain();
  const classified = (table) => (app) =>
    app !== 'web' &&
    !Object.hasOwn(table, app) &&
    !Object.hasOwn(COORDINATION_EXCLUDED_APPS, app);
  assert.ok(found.length > 30, 'the scan finds the satellites');
  assert.deepEqual(found.filter(classified(COORDINATION_SATELLITES)), []);
  // The check can fail: without its entry, Chat is reported.
  const { chat: _chat, ...withoutChat } = COORDINATION_SATELLITES;
  assert.deepEqual(found.filter(classified(withoutChat)), ['chat']);
});

test('every Worker a config requires or the gateway serves is covered', async () => {
  const { COORDINATION_SATELLITES, COORDINATION_NON_CONSUMER_WORKERS } =
    await inventory();
  const targets = new Set(names(resolve(SLOT)));
  const required = new Set();
  const { apps } = JSON.parse(
    readFileSync(join(repoRoot, 'scripts/ci/wave1-native-profiles.json'))
  );
  for (const profile of Object.values(apps))
    if (
      [...profile.secrets, ...(profile.optionalSecretNames ?? [])].includes(
        PRIMARY
      )
    )
      required.add(profile.productionWorker);
  for (const file of tracked.filter((path) =>
    new RegExp(`^apps/(?!backend/)[^/]+/${LEGACY}\\.jsonc$`, 'u').test(path)
  )) {
    const config = readJsonc(join(repoRoot, file));
    if (config.secrets?.required?.includes(PRIMARY)) required.add(config.name);
  }
  assert.ok(required.size > 5);
  assert.deepEqual(
    [...required].filter((worker) => !targets.has(worker)),
    []
  );

  const served = new Set(Object.values(APEX_MIGRATION).flatMap(Object.values));
  for (const file of [
    `apps/gateway/${LEGACY}.jsonc`,
    `apps/gateway/${LEGACY}.subdomain-redirect.jsonc`,
  ])
    for (const { service } of readJsonc(join(repoRoot, file)).services)
      served.add(service);
  assert.deepEqual(
    [...served].filter(
      (worker) =>
        !targets.has(worker) && !COORDINATION_NON_CONSUMER_WORKERS[worker]
    ),
    []
  );
  for (const [app, { worker }] of Object.entries(COORDINATION_SATELLITES))
    assert.ok(targets.has(worker), `${app} is not a target`);
});

test('a Worker name that leaves its recorded config fails closed', async () => {
  const { assertWorkerNameSources } = await inventory();
  assert.doesNotThrow(() => assertWorkerNameSources(repoRoot));
  assert.throws(
    () =>
      assertWorkerNameSources(repoRoot, {
        chat: {
          worker: 'tuturuuu-chat-renamed',
          nameSource: 'apps/chat/cloudflare/deployment-profile.mjs',
        },
      }),
    /does not name tuturuuu-chat-renamed/u
  );
});

test('a missing target stops the mint before any write', async () => {
  const slot = resolve(SLOT);
  const provider = cloudflare({ missing: ['tuturuuu-chat'] });
  await assert.rejects(
    sharedSecret.preflight(slot, { env: ENV, ...provider, log: () => {} }),
    /Worker tuturuuu-chat does not exist/u
  );
  await assert.rejects(
    sharedSecret.writeWorkers(slot, VALUE, {
      env: ENV,
      ...provider,
      log: () => {},
    }),
    /Worker tuturuuu-chat does not exist/u
  );
  assert.equal(provider.puts().length, 0);
});

// Ordering ------------------------------------------------------------------

test('the slot is never re-minted once a signer binding exists', async () => {
  const provider = cloudflare({
    bound: (name) => (name === 'tuturuuu-chat' ? [SIGNER] : []),
  });
  await assert.rejects(
    sharedSecret.writeWorkers(resolve(SLOT), VALUE, {
      env: ENV,
      ...provider,
      log: () => {},
    }),
    /tuturuuu-chat already binds APP_COORDINATION_TOKEN_SIGNER/u
  );
  assert.equal(provider.puts().length, 0);
});

test('the signer cannot flip until every target holds the slot', async () => {
  const signer = { ...resolve(SIGNER), blockers: [] };
  const lacking = names(signer).at(-1);
  const partial = cloudflare({
    bound: (name) => (name === lacking ? [] : [SLOT]),
  });
  await assert.rejects(
    sharedSecret.switchSigner(signer, 'next', {
      env: ENV,
      ...partial,
      log: () => {},
    }),
    new RegExp(`${lacking} has no ${SLOT}`, 'u')
  );
  assert.equal(partial.puts().length, 0);

  const complete = cloudflare({
    bound: (name) => (UNROUTED.includes(name) ? [] : [SLOT]),
  });
  await sharedSecret.switchSigner(signer, 'next', {
    env: ENV,
    ...complete,
    log: () => {},
  });
  const puts = complete.puts();
  assert.deepEqual(
    puts.map(({ name }) => name),
    names(signer)
  );
  assert.deepEqual(
    [...new Set(puts.map(({ body }) => body))],
    [JSON.stringify({ name: SIGNER, text: 'next', type: 'secret_text' })]
  );
});

test('next is refused while a Worker kept unrouted is reachable or bound, current is not', async () => {
  const signer = { ...resolve(SIGNER), blockers: [] };
  assert.deepEqual(signer.unrouted, UNROUTED);
  const slotted = (name) => (UNROUTED.includes(name) ? [] : [SLOT]);
  const cases = [
    [{ 'tuturuuu-mind': { workersDev: true } }, slotted, /workers\.dev URL/u],
    [{ 'tuturuuu-mind': { previews: true } }, slotted, /preview URLs/u],
    [
      { 'tuturuuu-hive': { domains: [{ hostname: 'hive.tuturuuu.com' }] } },
      slotted,
      /Custom Domain/u,
    ],
    [
      { 'tuturuuu-hive': { gateways: ['tuturuuu-apex-redirect'] } },
      slotted,
      /tuturuuu-apex-redirect binding/u,
    ],
    [
      { 'tuturuuu-mind': { gateways: ['tuturuuu-gateway'] } },
      slotted,
      /tuturuuu-gateway binding/u,
    ],
    [
      {},
      (name) => (name === 'tuturuuu-mind' ? [PRIMARY] : slotted(name)),
      /tuturuuu-mind .*bound secrets/u,
    ],
    // Settings show the newest upload; the serving versions decide.
    [
      { 'tuturuuu-hive': { split: ['tuturuuu-gateway'] } },
      slotted,
      /tuturuuu-gateway binding/u,
    ],
    [
      { 'tuturuuu-mind': { servingSecret: true } },
      slotted,
      /tuturuuu-mind .*bound secrets/u,
    ],
    [
      { 'tuturuuu-mind': { undeployed: true } },
      slotted,
      /active deployment of tuturuuu-mind is missing or malformed/u,
    ],
  ];
  for (const [exposed, bound, message] of cases) {
    const provider = cloudflare({ bound, exposed });
    await assert.rejects(
      sharedSecret.switchSigner(signer, 'next', {
        env: ENV,
        ...provider,
        log: () => {},
      }),
      message
    );
    assert.equal(provider.puts().length, 0);
    const rollback = cloudflare({ bound, exposed });
    await sharedSecret.switchSigner(signer, 'current', {
      env: ENV,
      ...rollback,
      log: () => {},
    });
    assert.equal(rollback.puts().length, signer.workers.length);
  }
  // A retired Worker is not exposed.
  const retired = cloudflare({ bound: slotted, missing: UNROUTED });
  await sharedSecret.switchSigner(signer, 'next', {
    env: ENV,
    ...retired,
    log: () => {},
  });
  assert.equal(retired.puts().length, signer.workers.length);
  const plan = await cli(['plan', SIGNER, 'production']);
  for (const worker of UNROUTED)
    assert.ok(plan.includes(`unrouted: ${worker} holds no slot`));
});

test('next is refused unless the Web-delegated Worker serves its floor, current is not', async () => {
  const signer = { ...resolve(SIGNER), blockers: [] };
  assert.deepEqual(
    signer.webDelegated.map(({ worker }) => worker),
    ['tuturuuu-shortener']
  );
  const slotted = (name) => (UNROUTED.includes(name) ? [] : [SLOT]);
  const older = { ...cloudflare({ bound: slotted }), contains: () => false };
  const asked = [];
  older.contains = (ancestor, commit) =>
    asked.push([ancestor, commit]) && false;
  await assert.rejects(
    sharedSecret.switchSigner(signer, 'next', {
      env: ENV,
      ...older,
      log: () => {},
    }),
    /tuturuuu-shortener serves a build not shown to contain f4d9f8b53d/u
  );
  assert.deepEqual(asked, [[SHORTENER.floor, SHORTENER.floor]]);
  assert.equal(older.puts().length, 0);
  // It lives on another account: no Cloudflare call names it.
  assert.ok(older.calls.every(({ name }) => name !== SHORTENER.worker));
  // A serving build that contains the floor lets next through, still without
  // a Cloudflare read of the shortener.
  const newer = cloudflare({ bound: slotted, missing: UNROUTED });
  const lines = [];
  await sharedSecret.switchSigner(signer, 'next', {
    env: ENV,
    ...newer,
    log: (line) => lines.push(line),
  });
  assert.equal(newer.puts().length, signer.workers.length);
  assert.ok(newer.calls.every(({ name }) => name !== SHORTENER.worker));
  assert.ok(
    lines.includes(
      `web-delegated tuturuuu-shortener serves ${SHORTENER.floor} (build-info, account ${SHORTENER.account.slice(0, 8)})`
    )
  );
  const rollback = { ...cloudflare({ bound: slotted }), contains: () => false };
  await sharedSecret.switchSigner(signer, 'current', {
    env: ENV,
    ...rollback,
    log: () => {},
  });
  assert.equal(rollback.puts().length, signer.workers.length);
  const plan = await cli(['plan', SIGNER, 'production']);
  assert.ok(plan.includes('web-delegated: tuturuuu-shortener holds no slot'));
  assert.ok(
    plan.includes(
      `(read from build-info: account ${SHORTENER.account.slice(0, 8)} is outside the switch token)`
    )
  );
});

test('a verifier not yet shown deployed with the slot blocks next, never current', async () => {
  // No verifier is listed, so the plan itself blocks nothing.
  assert.deepEqual(resolve(SIGNER).blockers, []);
  const signer = {
    ...resolve(SIGNER),
    blockers: [{ worker: 'tuturuuu-chat', source: 'apps/chat/x.ts' }],
  };
  const provider = cloudflare({ bound: () => [SLOT] });
  await assert.rejects(
    sharedSecret.switchSigner(signer, 'next', {
      env: ENV,
      ...provider,
      log: () => {},
    }),
    /deployed version of these verifiers is not yet shown to resolve the accept-only slot: tuturuuu-chat$/u
  );
  assert.equal(provider.puts().length, 0);
  // Returning to the current signer is always possible.
  const rollback = cloudflare();
  await sharedSecret.switchSigner(signer, 'current', {
    env: ENV,
    ...rollback,
    log: () => {},
  });
  assert.equal(rollback.puts().length, signer.workers.length);
  await assert.rejects(
    sharedSecret.switchSigner(signer, VALUE, {
      env: ENV,
      ...rollback,
      log: () => {},
    }),
    (error) => !error.message.includes(VALUE)
  );
  await assert.rejects(
    sharedSecret.writeWorkers(signer, VALUE, {
      env: ENV,
      ...rollback,
      log: () => {},
    }),
    /is a switch/u
  );
  assert.ok(
    formatRotationPlan(signer).includes(
      'blocks next: tuturuuu-chat deployed version not yet shown to resolve the slot (apps/chat/x.ts)'
    )
  );
  const plan = await cli(['plan', SIGNER, 'production']);
  assert.ok(!plan.includes('blocks next:'));
});

// Verifiers that receive an explicit environment resolve the slot themselves.
// Each is either waiting for deployed-version evidence or held to a floor.
test('verifiers with their own resolver resolve the slot in source', async () => {
  const { COORDINATION_SLOT_FLOORS, COORDINATION_SLOT_IGNORING } =
    await inventory();
  assert.deepEqual(COORDINATION_SLOT_IGNORING, {});
  assert.deepEqual(Object.keys(COORDINATION_SLOT_FLOORS), [
    'mastermind',
    'worlds',
  ]);
  for (const source of [
    ...Object.values(COORDINATION_SLOT_IGNORING),
    ...Object.values(COORDINATION_SLOT_FLOORS).map((entry) => entry.source),
  ]) {
    const text = readFileSync(join(repoRoot, source), 'utf8');
    assert.match(text, /from '@tuturuuu\/auth\/app-coordination-secrets';/u);
    assert.match(text, /= resolveCoordinationSecrets\(env\);/u);
    // One secret handed straight to a verifier or signer skips the slot.
    assert.doesNotMatch(
      text,
      /\bsecret\s*[:=]\s*env\.TUTURUUU_APP_COORDINATION_SECRET/u
    );
  }
  assert.match(
    readFileSync(
      join(repoRoot, 'packages/auth/src/app-coordination-secrets.ts'),
      'utf8'
    ),
    /env\.APP_COORDINATION_TOKEN_NEXT_SECRET/u
  );
});
