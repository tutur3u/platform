// Delivery targets for the dispatch-only secret workflows
// (.github/workflows/shared-secret-write.yaml and supabase-family-key.yaml).
//
// Every identifier here is hard-coded on purpose: a dispatch chooses only a
// listed secret and a listed environment, never a free-text destination.
// Nothing in this module reads or prints a secret value.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  assertWorkerNameSources,
  COORDINATION_SATELLITES,
  COORDINATION_UNROUTED_WORKERS,
  COORDINATION_WEB_DELEGATED,
  readCoordinationFamilyWorkers,
  slotFloorWorkers,
  slotIgnoringWorkers,
  switchDeferredWorkers,
} from './app-coordination-inventory.mjs';
import { readJsonc } from './gateway-deploy-config.mjs';

export const CLOUDFLARE_ACCOUNT_ID = 'e8912e2867beecc673d171907bf09649';
export const SUPABASE_PROJECT_REF = 'nzamlzqfdwaaxdefwraj';
export const SUPABASE_FAMILY_KEY_NAME = 'cf_web_families';
export const SUPABASE_FAMILY_BINDING = 'SUPABASE_SECRET_KEY';

export const FAMILIES_FILE = 'apps/web/cloudflare/opennext/families.json';
export const VINEXT_FAMILIES_FILE = 'apps/web/cloudflare/vinext/families.json';
// Used only while FAMILIES_FILE does not exist at the checked-out commit.
export const FALLBACK_FAMILY_WORKERS = Object.freeze([
  'tuturuuu-web-api-identity',
]);

export const ENVIRONMENTS = Object.freeze(['staging', 'production']);
const WORKER_NAME = /^tuturuuu-[a-z0-9][a-z0-9-]{0,62}$/;

function assertWorkerName(name) {
  assert.ok(
    typeof name === 'string' && WORKER_NAME.test(name),
    'invalid Worker name in the family inventory'
  );
  return name;
}

/**
 * Worker names of the web route families in `families.json` (an object with a
 * `families` array of `{ worker, enabled?, auth? }`). Without the file the
 * fallback list applies; a present but malformed file fails closed.
 */
export function readFamilyWorkers(root, { authOnly = false } = {}) {
  let text;
  try {
    text = readFileSync(join(root, FAMILIES_FILE), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [...FALLBACK_FAMILY_WORKERS];
    throw error;
  }
  const { families } = JSON.parse(text);
  assert.ok(
    Array.isArray(families) && families.length > 0,
    'family inventory has no families'
  );
  const workers = families
    .filter((family) => family?.enabled !== false)
    // A family is an auth consumer unless it opts out with `auth: false`.
    .filter((family) => !authOnly || family?.auth !== false)
    .map((family) => assertWorkerName(family?.worker));
  assert.equal(
    new Set(workers).size,
    workers.length,
    'family inventory repeats a Worker'
  );
  assert.ok(workers.length > 0, 'family inventory selects no Worker');
  return workers;
}

const stagingName = (worker) => `${worker}-staging`;
const forEnvironment = (worker, environment) =>
  environment === 'production' ? worker : stagingName(worker);

const FAMILY_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

/**
 * vinext Workers of the web route families: `tuturuuu-web-vinext-<id>` for
 * each family in the vinext table (`VINEXT_FAMILIES_FILE`) marked
 * `activated`, i.e. published and routed by the gateway. A not-yet-activated
 * family stays out of every destination list, because preflight refuses to
 * write while any listed Worker is missing.
 */
export function readVinextWorkers(root) {
  let text;
  try {
    text = readFileSync(join(root, VINEXT_FAMILIES_FILE), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const { families } = JSON.parse(text);
  assert.ok(Array.isArray(families), 'vinext family table has no families');
  const workers = families
    .filter((family) => family?.activated === true)
    .map((family) => {
      assert.ok(
        typeof family.id === 'string' && FAMILY_ID.test(family.id),
        'invalid family id for vinext delivery'
      );
      const worker = assertWorkerName(`tuturuuu-web-vinext-${family.id}`);
      assert.ok(
        family.worker === undefined || family.worker === worker,
        'vinext family Worker name does not match its id'
      );
      return worker;
    });
  assert.equal(
    new Set(workers).size,
    workers.length,
    'vinext family table repeats a family'
  );
  return workers;
}

const target = (name, binding, group) => ({ name, binding, group });

/** The web side: vinext Workers carry the web project's variable name. */
const vinextTargets = (root, environment, binding) =>
  readVinextWorkers(root).map((worker) =>
    target(forEnvironment(worker, environment), binding, 'web')
  );

const peer = (worker, binding) => (_root, environment) => [
  target(forEnvironment(worker, environment), binding, 'peer'),
];

/**
 * Every signer and verifier of the app-coordination chain: the satellite
 * Workers, then the web Workers, so a switch reaches Web last.
 */
function coordinationTargets(root, environment, binding) {
  const web = [
    ...readCoordinationFamilyWorkers(root, FAMILIES_FILE).map((worker) =>
      target(
        forEnvironment(assertWorkerName(worker), environment),
        binding,
        'web'
      )
    ),
    ...vinextTargets(root, environment, binding),
  ];
  assert.ok(
    web.length > 0,
    'no activated web Worker for the coordination chain'
  );
  assertWorkerNameSources(root);
  return [
    ...Object.values(COORDINATION_SATELLITES).flatMap(({ worker }) =>
      peer(worker, binding)(root, environment)
    ),
    ...web,
  ];
}

const coordinationEntry = (binding, rules) => ({
  environments: ['production'],
  allScopeOnly: true,
  newestServing: true,
  ...rules,
  targets: (root, environment) => {
    const deferred = new Set(
      (rules.deferred?.() ?? []).map(({ worker }) =>
        forEnvironment(worker, environment)
      )
    );
    return coordinationTargets(root, environment, binding).filter(
      ({ name }) => !deferred.has(name)
    );
  },
});

/**
 * The per-secret target table.
 *
 * `mode` says how a new destination gets the value:
 *   mint           shared-secret-write.yaml generates one value for every
 *                  Worker target (a rotation everywhere at once)
 *   copy           the current value, held in a GitHub secret, is piped to
 *                  the web targets only with scope web (no rotation)
 *   operator-copy  the value lives on an operator host; the operator pipes it
 *                  to `write workers <secret> production web`
 *   switch         not a secret value: shared-secret-write.yaml writes the
 *                  chosen literal `current` or `next` to every target
 * `allScopeOnly` refuses scope web. `refuseWhenBound` stops a mint while any
 * target holds that name. `requireBound` and `blockers` stop a switch to
 * `next` until every target holds that name and no verifier is listed as not
 * yet shown, as deployed, to resolve it. `unrouted` lists Workers outside the
 * targets that a switch to `next` reads live and refuses while any is exposed.
 * `webDelegated` lists Workers outside the targets that defer assurance to
 * Web; a switch to `next` reads each live and refuses unless it serves one
 * build that contains its `floor`. `slotFloors` lists targets shown, as
 * deployed, to resolve the slot; the slot mint and a switch to `next` read
 * each live, before all writes and again before its own, and refuse unless
 * it serves its newest version, released from a commit containing `floor`.
 * `deferred` lists slot holders a switch leaves out: they keep signing with
 * `current`; a switch to `next` reads that each still holds the slot and
 * never writes it.
 * `newestServing` makes a mint and a switch to `next` read every target live,
 * before all writes and again before its own, and refuse unless its newest
 * version is the only one serving: a secret write deploys a copy of the newest
 * version, so a staged upload would go live with it.
 * `targets(root, environment)` lists `{ name, binding, group }`, where `group`
 * is `web` (apps/web Workers), `peer` (the other side of the protocol) or
 * `sender` (another app Worker that sends with the same value).
 * `environments` limits an entry whose peers have no `-staging` twin.
 */
export const SHARED_SECRETS = Object.freeze({
  APP_COORDINATION_TOKEN_NEXT_SECRET: coordinationEntry(
    'APP_COORDINATION_TOKEN_NEXT_SECRET',
    // A second mint after a promotion would reject tokens the slot signed.
    {
      mode: 'mint',
      refuseWhenBound: 'APP_COORDINATION_TOKEN_SIGNER',
      slotFloors: slotFloorWorkers,
    }
  ),
  APP_COORDINATION_TOKEN_SIGNER: coordinationEntry(
    'APP_COORDINATION_TOKEN_SIGNER',
    {
      mode: 'switch',
      requireBound: 'APP_COORDINATION_TOKEN_NEXT_SECRET',
      blockers: slotIgnoringWorkers,
      deferred: switchDeferredWorkers,
      slotFloors: slotFloorWorkers,
      unrouted: () => Object.keys(COORDINATION_UNROUTED_WORKERS),
      webDelegated: () =>
        Object.values(COORDINATION_WEB_DELEGATED).map(
          ({ worker, buildInfo, appName, floor, account, proof }) => ({
            worker,
            buildInfo,
            appName,
            floor,
            account,
            proof,
          })
        ),
    }
  ),
  ABUSE_GUARD_SECRET: {
    mode: 'mint',
    targets: (root, environment) => [
      ...peer('tuturuuu-abuse-guard', 'ABUSE_GUARD_SECRETS')(root, environment),
      ...vinextTargets(root, environment, 'ABUSE_GUARD_SECRET'),
    ],
  },
  WEB_MULTI_ACCOUNT_SESSION_SECRET: {
    mode: 'mint',
    targets: (root, environment) => [
      ...readFamilyWorkers(root, { authOnly: true }).map((worker) =>
        target(
          forEnvironment(worker, environment),
          'WEB_MULTI_ACCOUNT_SESSION_SECRET',
          'web'
        )
      ),
      ...vinextTargets(root, environment, 'WEB_MULTI_ACCOUNT_SESSION_SECRET'),
    ],
  },
  ABUSE_GUARD_KEY_PEPPER: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => [
      // The Workers that hold the pepper today. Meet reads it as optional
      // and Mind has none, so writing one would switch their guard on.
      ...['tuturuuu-cms', 'tuturuuu-nova', 'tuturuuu-rewise'].flatMap(
        (worker) => peer(worker, 'ABUSE_GUARD_KEY_PEPPER')(root, environment)
      ),
      ...vinextTargets(root, environment, 'ABUSE_GUARD_KEY_PEPPER'),
    ],
  },
  // Separate client-side bucket pepper for the six native satellite Workers
  // (mail, calendar, finance, contacts, ai, inventory). Kept independent of
  // ABUSE_GUARD_KEY_PEPPER so seeding or rotating these six Workers never
  // touches cms/nova/rewise or the web-vinext group (including api-core).
  ABUSE_GUARD_KEY_PEPPER_NATIVE_WORKERS: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) =>
      [
        'tuturuuu-mail',
        'tuturuuu-calendar',
        'tuturuuu-finance',
        'tuturuuu-contacts',
        'tuturuuu-ai',
        'tuturuuu-inventory',
      ].flatMap((worker) =>
        peer(worker, 'ABUSE_GUARD_KEY_PEPPER')(root, environment)
      ),
  },
  CLOUDFLARE_COORDINATION_TOKEN: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => [
      ...peer('tuturuuu-coordination', 'COORDINATION_TOKEN')(root, environment),
      // The other senders, which call `coordinate()` from
      // @tuturuuu/utils/coordination. The admin app keeps the deployed Worker
      // name tuturuuu-infrastructure.
      ...['tuturuuu-infrastructure', 'tuturuuu-calendar'].map((worker) =>
        target(
          forEnvironment(worker, environment),
          'CLOUDFLARE_COORDINATION_TOKEN',
          'sender'
        )
      ),
      ...vinextTargets(root, environment, 'CLOUDFLARE_COORDINATION_TOKEN'),
    ],
  },
  MASTERMIND_STORE_TOKEN: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => [
      ...peer('tuturuuu-mastermind-store', 'MASTERMIND_STORE_TOKENS')(
        root,
        environment
      ),
      // The ship collector writes the Ship snapshot with the same token.
      target(
        forEnvironment('tuturuuu-cron-control', environment),
        'MASTERMIND_STORE_TOKEN',
        'sender'
      ),
      ...vinextTargets(root, environment, 'MASTERMIND_STORE_TOKEN'),
    ],
  },
  // Web's api-core relays Mastermind Ship's Check now to Cron Control over
  // its CRON_CONTROL service binding with this bearer.
  MASTERMIND_SHIP_CHECK_TOKEN: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => [
      ...peer('tuturuuu-cron-control', 'MASTERMIND_SHIP_CHECK_TOKEN')(
        root,
        environment
      ),
      ...vinextTargets(root, environment, 'MASTERMIND_SHIP_CHECK_TOKEN'),
    ],
  },
  // Web's api-core relays a platform operator's job listing and resume to
  // Cron Control over its CRON_CONTROL service binding with this bearer. It
  // is not the operator token, which no web Worker holds.
  CRON_CONTROL_RELAY_TOKEN: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => {
      // Only api-core has the CRON_CONTROL binding and serves the relay
      // routes, so no other web Worker receives the bearer.
      const apiCore = vinextTargets(
        root,
        environment,
        'CRON_CONTROL_RELAY_TOKEN'
      ).filter(
        ({ name }) =>
          name === forEnvironment('tuturuuu-web-vinext-api-core', environment)
      );
      // Without api-core a mint would rotate Cron Control alone.
      assert.equal(
        apiCore.length,
        1,
        'api-core is not an activated vinext Worker'
      );
      return [
        ...peer('tuturuuu-cron-control', 'CRON_CONTROL_RELAY_TOKEN')(
          root,
          environment
        ),
        ...apiCore,
      ];
    },
  },
  // Cron Control signs Admin's cron routes with CRON_SECRET_INFRASTRUCTURE;
  // Admin (deployed as tuturuuu-infrastructure) checks it as CRON_SECRET and
  // forwards it to Calendar, which checks the same value as CRON_SECRET.
  CRON_SECRET_INFRASTRUCTURE: {
    mode: 'mint',
    environments: ['production'],
    targets: (root, environment) => [
      target(
        forEnvironment('tuturuuu-cron-control', environment),
        'CRON_SECRET_INFRASTRUCTURE',
        'sender'
      ),
      ...peer('tuturuuu-infrastructure', 'CRON_SECRET')(root, environment),
      ...peer('tuturuuu-calendar', 'CRON_SECRET')(root, environment),
    ],
  },
  MEET_REALTIME_TOKEN_SECRET: {
    mode: 'copy',
    environments: ['production'],
    targets: (root, environment) =>
      vinextTargets(root, environment, 'MEET_REALTIME_TOKEN_SECRET'),
  },
  CRON_CONTROL_DELIVERY_TOKEN: {
    mode: 'copy',
    environments: ['production'],
    targets: (root, environment) =>
      vinextTargets(root, environment, 'CRON_CONTROL_DELIVERY_TOKEN'),
  },
  TUTURUUU_DEVBOX_CONTROL_TOKEN: {
    mode: 'copy',
    environments: ['production'],
    targets: (root, environment) =>
      vinextTargets(root, environment, 'TUTURUUU_DEVBOX_CONTROL_TOKEN'),
  },
  MASTERMIND_FLEET_PUBLISHER_SECRET: {
    mode: 'operator-copy',
    environments: ['production'],
    targets: (root, environment) =>
      vinextTargets(root, environment, 'MASTERMIND_FLEET_PUBLISHER_SECRET'),
  },
  MASTERMIND_PUSH_HMAC_SECRET: {
    mode: 'operator-copy',
    environments: ['production'],
    targets: (root, environment) =>
      vinextTargets(root, environment, 'MASTERMIND_PUSH_HMAC_SECRET'),
  },
});

export const SCOPES = Object.freeze(['all', 'web']);

export function resolveSharedSecret({
  secret,
  environment,
  root = '.',
  scope = 'all',
}) {
  assert.ok(
    Object.hasOwn(SHARED_SECRETS, secret),
    'secret must be one of the listed names'
  );
  assert.ok(ENVIRONMENTS.includes(environment), 'unknown environment');
  assert.ok(SCOPES.includes(scope), 'scope must be all or web');
  const entry = SHARED_SECRETS[secret];
  assert.ok(
    (entry.environments ?? ENVIRONMENTS).includes(environment),
    `${secret} has no ${environment} destinations`
  );
  assert.ok(
    !entry.allScopeOnly || scope === 'all',
    `${secret} reaches every signer and verifier: use scope all`
  );
  return {
    secret,
    environment,
    mode: entry.mode,
    scope,
    ...(entry.refuseWhenBound && { refuseWhenBound: entry.refuseWhenBound }),
    ...(entry.requireBound && { requireBound: entry.requireBound }),
    ...(entry.blockers && { blockers: entry.blockers() }),
    ...(entry.unrouted && { unrouted: entry.unrouted() }),
    ...(entry.webDelegated && { webDelegated: entry.webDelegated() }),
    ...(entry.slotFloors && { slotFloors: entry.slotFloors() }),
    ...(entry.deferred && { deferred: entry.deferred() }),
    ...(entry.newestServing && { newestServing: true }),
    workers: entry
      .targets(root, environment)
      .filter((item) => scope === 'all' || item.group === 'web')
      .map(({ name, binding, group }) => ({
        name: assertWorkerName(name),
        binding,
        type: 'secret_text',
        group,
      })),
  };
}

function readSupabaseFamilyWorkers(root) {
  const { families } = JSON.parse(
    readFileSync(join(root, FAMILIES_FILE), 'utf8')
  );
  assert.ok(Array.isArray(families), 'family inventory has no families');
  const optedIn = families.filter((family) => family?.supabaseSecret === true);
  assert.ok(optedIn.length > 0, 'no families opted in to the Supabase key');
  const workers = optedIn.map(({ id, worker }) => {
    const name = assertWorkerName(worker);
    assert.ok(
      typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id),
      'invalid family id for Supabase key delivery'
    );
    const configPath = join(
      root,
      dirname(FAMILIES_FILE),
      'wrangler.' + id + '.jsonc'
    );
    assert.ok(existsSync(configPath), 'missing family Worker config for ' + id);
    const config = readJsonc(configPath);
    assert.ok(
      config?.name === name,
      'family Worker name does not match its config'
    );
    assert.ok(
      config.account_id === CLOUDFLARE_ACCOUNT_ID &&
        Array.isArray(config.secrets?.required) &&
        config.secrets.required.includes(SUPABASE_FAMILY_BINDING),
      'family Worker config must declare the reviewed account and require SUPABASE_SECRET_KEY'
    );
    assert.ok(
      config.vars?.APP_COORDINATION_TOKEN_DISABLE_SUPABASE_FALLBACK === '1',
      'family Worker config must disable the Supabase coordination token fallback'
    );
    return name;
  });
  assert.equal(
    new Set(workers).size,
    workers.length,
    'family inventory repeats a Worker'
  );
  return workers;
}

export function resolveSupabaseFamilyTargets(root = '.') {
  return {
    projectRef: SUPABASE_PROJECT_REF,
    keyName: SUPABASE_FAMILY_KEY_NAME,
    workers: readSupabaseFamilyWorkers(root).map((name) => ({
      name,
      binding: SUPABASE_FAMILY_BINDING,
      type: 'secret_text',
    })),
  };
}
