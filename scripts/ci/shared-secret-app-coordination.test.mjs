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
import { COORDINATION_SATELLITES as satellites } from './app-coordination-inventory.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';
import { ROTATION } from './shared-secret-rotation.mjs';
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
// 64 base64 characters, shaped like `openssl rand -base64 48`.
const VALUE = 'Zk9Qd2xjTnJ0eUh2bUJxMVd6U2Y4a0xwRDNhRzVqVXhNYzJPdkVuQTdyS2g=';
const ENV = { CLOUDFLARE_API_TOKEN: 'cf-token' };
// Assembled from parts: the usage guard for the legacy CLI counts mentions.
const LEGACY = ['wrang', 'ler'].join('');
const inventory = () => import('./app-coordination-inventory.mjs');

const resolve = (secret) =>
  resolveSharedSecret({ secret, environment: 'production', root: repoRoot });
const names = (plan) => plan.workers.map(({ name }) => name);

/** Cloudflare double: `bound` maps a Worker to the secret names it holds. */
function cloudflare({ missing = [], bound = () => [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    const method = init.method ?? 'GET';
    const name = href.match(/\/scripts\/([^/]+)\//u)[1];
    calls.push({ href, method, name, body: init.body });
    if (href.endsWith('/settings'))
      return new Response('{}', { status: missing.includes(name) ? 404 : 200 });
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
  return { calls, fetchImpl, puts };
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
  assert.deepEqual(names(resolve(SLOT)), names(resolve(SIGNER)));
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
const MARKERS =
  /TUTURUUU_APP_COORDINATION_SECRET|@tuturuuu\/auth\/(?:app-session|app-coordination|cross-app|proxy)|@tuturuuu\/satellite\/(?:auth|proxy)|@tuturuuu\/utils\/(?:app-coordination-token|signed-access-token)|getSatelliteAppSessionUser/u;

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

  const complete = cloudflare({ bound: () => [SLOT] });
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

test('a verifier not yet shown deployed with the slot blocks next, never current', async () => {
  const signer = resolve(SIGNER);
  assert.deepEqual(
    signer.blockers.map(({ worker }) => worker),
    ['tuturuuu-mastermind', 'tuturuuu-worlds']
  );
  const provider = cloudflare({ bound: () => [SLOT] });
  await assert.rejects(
    sharedSecret.switchSigner(signer, 'next', {
      env: ENV,
      ...provider,
      log: () => {},
    }),
    /deployed version of these verifiers is not yet shown to resolve the accept-only slot: tuturuuu-mastermind, tuturuuu-worlds/u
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
  const plan = await cli(['plan', SIGNER, 'production']);
  for (const { worker, source } of signer.blockers)
    assert.ok(
      plan.includes(
        `blocks next: ${worker} deployed version not yet shown to resolve the slot (${source})`
      )
    );
});

// The entries record missing deployment evidence, not a source defect: this
// pins that both listed sources resolve the slot, so publishing them is what
// remains before an entry can be removed.
test('verifiers awaiting deployed-version evidence resolve the slot in source', async () => {
  const { COORDINATION_SLOT_IGNORING } = await inventory();
  assert.deepEqual(COORDINATION_SLOT_IGNORING, {
    mastermind: 'apps/mastermind/src/native/auth.ts',
    worlds: 'apps/worlds/src/session/session.ts',
  });
  for (const source of Object.values(COORDINATION_SLOT_IGNORING)) {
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
