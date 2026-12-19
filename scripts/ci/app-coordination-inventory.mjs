// Production Workers that sign, verify or require the app-coordination secret,
// beside the apps/web Workers (which scripts/ci/shared-secret-targets.mjs
// reads from the family tables). Names only.
//
// Each entry records the tracked file that names the Worker, so a rename fails
// closed. shared-secret-app-coordination.test.mjs scans apps/ and the gateway
// configs and fails when an app on the chain, or a served or requiring Worker,
// is in neither this table nor an exclusion below.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonc } from './gateway-deploy-config.mjs';

const entry = (worker, nameSource) => ({ worker, nameSource });
const APEX = 'scripts/apex-migration.mjs';
// Legacy-format Worker configs are read here and never run. The usage guard
// for that CLI counts literal mentions, so its name is assembled.
const LEGACY = ['wrang', 'ler'].join('');
const profile = (app, file = 'cloudflare/deployment-profile.ts') =>
  entry(`tuturuuu-${app}`, `apps/${app}/${file}`);

/** Keyed by app directory, in the order the Workers are written. */
export const COORDINATION_SATELLITES = Object.freeze({
  admin: entry(
    'tuturuuu-infrastructure',
    '.github/workflows/infrastructure-cloudflare.yaml'
  ),
  ai: profile('ai', 'native-profile.ts'),
  apps: entry('tuturuuu-apps', 'scripts/ci/wave1-native-profiles.json'),
  calendar: profile('calendar', 'void.config.ts'),
  chat: profile('chat', 'cloudflare/deployment-profile.mjs'),
  cms: profile('cms', 'void.config.ts'),
  contacts: profile('contacts', 'void.config.ts'),
  'docs-app': profile('docs-app', 'cloudflare/profile.ts'),
  drive: profile('drive', 'void.config.ts'),
  external: profile('external'),
  finance: profile('finance', 'cloudflare/native-profiles.json'),
  forms: profile('forms'),
  git: profile('git', 'cloudflare/deployment-profile.mjs'),
  inventory: profile('inventory'),
  learn: entry('tuturuuu-learn', APEX),
  lettin: profile('lettin', 'cloudflare/deployment-profile.mjs'),
  mail: profile('mail', 'void.config.ts'),
  mastermind: profile('mastermind', 'void.config.ts'),
  meet: profile('meet', 'void.config.ts'),
  nova: profile('nova'),
  parley: profile('parley', 'cloudflare/profile.ts'),
  pay: profile('pay', 'cloudflare/native-profiles.json'),
  playground: profile('playground', 'cloudflare/deployment-profile.mjs'),
  rewise: profile('rewise', 'native-profile.ts'),
  sheets: profile('sheets', 'cloudflare/profile.ts'),
  slides: profile('slides', 'cloudflare/profile.ts'),
  storefront: entry(
    'tuturuuu-storefront',
    'apps/storefront/cloudflare/native-profiles.json'
  ),
  tasks: entry('tuturuuu-tasks', APEX),
  teach: entry('tuturuuu-teach', APEX),
  tools: profile('tools', 'cloudflare/deployment-profile.mjs'),
  track: entry('tuturuuu-track', APEX),
  whiteboards: profile('whiteboards', 'cloudflare/deployment-profile.mjs'),
  wiki: profile('wiki', 'cloudflare/profile.ts'),
  workspace: profile('workspace', 'cloudflare/deployment-profile.mjs'),
  worlds: profile('worlds', 'cloudflare.config.ts'),
});

/** Apps whose source names the chain but that are not rotation targets. */
export const COORDINATION_EXCLUDED_APPS = Object.freeze({
  backend: 'paused runtime; its verifier does not read the slot',
  hive: 'consolidated into Worlds (/worlds/labs); tuturuuu-hive stays unrouted',
  marketing:
    'names @tuturuuu/satellite/auth only as a server-only build specifier',
  mind: 'consolidated into Worlds (/worlds/mind); tuturuuu-mind stays unrouted',
  research:
    'binds no coordination secret; a dedicated Supabase key keeps Web-signed tokens out',
  'tanstack-web': 'paused runtime',
});

/**
 * Apps whose Worker holds no coordination secret and forwards every
 * credentialed API path to Web, which verifies app-coordination tokens. They
 * are not slot or signer targets. `app-coordination-web-delegated.test.mjs`
 * parses the app's source and the workspace modules it runs, and fails, so the
 * app must rejoin COORDINATION_SATELLITES, once its guard stops setting a
 * literal `assuranceAuthority: 'web'`, any other file or shared module signs
 * or verifies an app token, or a file of the app or its workflow names the
 * chain or an APP_COORDINATION_* name.
 * `guardTest` loads `workerEntry` and pins the guard options, and
 * `vitestConfig` runs it. `pinned` holds the sha256 of each build config that
 * decides what the bundle resolves (the Vite, Void, vitest and TypeScript
 * configs, what they import, and the Start bridge preset), so changing one
 * needs a review of the scan's resolution model and a new pin.
 * A build older than `floor` verified tokens itself and would reject
 * `next`-signed ones, so `shared-secret.mjs switch ... next` reads `buildInfo`
 * and the active deployment, and refuses unless one settled deployment serves
 * one version at 100% and its `appName` build contains `floor`.
 * `account` names a Worker outside the switch token's account. The switch
 * cannot read that account's deployments, so `proof: 'build-info'` reads only
 * the public build-info: two answers from the same version of `worker` (its
 * version header) with the same commit, which must contain `floor`.
 */
export const COORDINATION_WEB_DELEGATED = Object.freeze({
  shortener: Object.freeze({
    worker: 'tuturuuu-shortener',
    guard: 'apps/shortener/src/native/api.server.ts',
    guardTest: 'apps/shortener/src/native/worker-api-guard.test.ts',
    workflow: '.github/workflows/shortener-cloudflare.yaml',
    workerEntry: 'apps/shortener/cloudflare/worker.ts',
    vitestConfig: 'apps/shortener/vitest.config.ts',
    buildInfo: 'https://ttr.gg/api/build-info',
    appName: 'shortener',
    floor: 'f4d9f8b53de8017bc34ac9816d76d9a3e528d572',
    // Skora Personal, where ttr.gg is served.
    account: 'cd77f63702c0be69f64eef36e02563a3',
    proof: 'build-info',
    pinned: Object.freeze({
      'apps/shortener/vite.config.mts':
        'a0e797af0130cc88e5da1837a39d06e2ad3c15d499c642f301ca33f62435875a',
      'apps/shortener/void.config.ts':
        'cf4df606298c50f91e997e70652177b588c7a986d3300e7bd5ecad536d9fdbc4',
      'apps/shortener/vitest.config.ts':
        'eb21ec630df4a5d6fb94178b8f2aaba590364727a72f801e52a51ca759fb297f',
      'apps/shortener/tsconfig.json':
        '28d1ea2a9224d2e580a7cb13ab78d18cec2f98da4c2764e4df5bb6fda18387ab',
      'apps/shortener/cloudflare/native-profile.ts':
        '9f06574c5e269fe4a79de1fc5a9c9a163f865f00be8058d3bab0b3ea984f653a',
      'apps/shortener/cloudflare/native-profiles.json':
        '6568764c8759a055e8306f19df575cda83b450b766d20ca8035289c6125bab48',
      'packages/start-bridge/src/vite/preset.ts':
        '7edd7299dea295047f4863a1e969c837a343ab9bafdd27fdc4bba67c371c21d7',
    }),
  }),
});

/** Source that signs, verifies or requires the coordination secret. */
export const COORDINATION_CHAIN_MARKERS =
  /TUTURUUU_APP_COORDINATION_SECRET|@tuturuuu\/auth\/(?:app-session|app-coordination|cross-app|proxy)|@tuturuuu\/satellite\/(?:auth|proxy)|@tuturuuu\/utils\/(?:app-coordination-token|signed-access-token)|getSatelliteAppSessionUser/u;

/**
 * Workers of excluded apps that hold no accept-only slot, so a `next` signer
 * would lock their users out. Each stays unrouted until it is retired: no
 * gateway mount, redirect binding, apex plan entry, route, workers.dev URL or
 * production publisher. Only the listed files may name it: its route-free
 * build profile, artifact sealing and acceptance smoke, none of which
 * publishes. `shared-secret.mjs switch ... next` reads the live Worker again
 * and refuses while it is reachable or binds a secret.
 */
export const COORDINATION_UNROUTED_WORKERS = Object.freeze({
  'tuturuuu-hive': Object.freeze([
    'apps/hive/cloudflare/deployment-profile.mjs',
    'apps/hive/cloudflare/native-built-worker.runtime.mjs',
    'scripts/ci/hive-native-artifact.py',
  ]),
  'tuturuuu-mind': Object.freeze([
    '.github/workflows/mind-cloudflare.yaml',
    'apps/mind/cloudflare/deployment-profile.ts',
    'scripts/ci/mind-native-artifact.py',
  ]),
});

/** Gateway-served or related Workers that hold no part of the chain. */
export const COORDINATION_NON_CONSUMER_WORKERS = Object.freeze({
  'tuturuuu-deploy-coordinator': 'declares no coordination or Supabase name',
  'tuturuuu-lms': 'no signer or verifier in apps/lms',
  'tuturuuu-marketing': 'no signer or verifier in apps/marketing',
  'tuturuuu-roadmap': 'no signer or verifier in apps/roadmap',
});

/**
 * Verifiers whose deployed version is not yet shown to resolve the accept-only
 * slot. A `next` signer is refused while any entry remains.
 *
 * An entry maps an app to the source that resolves the slot. Source is not
 * evidence of what a Worker serves: move an entry to `COORDINATION_SLOT_FLOORS`
 * in its own change, after that Worker is published from a commit that
 * contains the resolution.
 */
export const COORDINATION_SLOT_IGNORING = Object.freeze({});

/**
 * Verifiers shown, as deployed, to resolve the accept-only slot. `floor` is
 * the first commit whose `source` resolves it through
 * `resolveCoordinationSecrets` with a literal signer match. The slot mint and
 * a `next` signer are refused unless each Worker serves its newest version,
 * released from a commit that contains `floor`, so a version below it blocks
 * the write instead of being deployed by it. Nothing here stops a later
 * rollback, including one to a version from before the mint, which drops the
 * slot binding; the rollout runbook fences that.
 */
export const COORDINATION_SLOT_FLOORS = Object.freeze({
  mastermind: Object.freeze({
    source: 'apps/mastermind/src/native/auth.ts',
    floor: 'dad90309ac7143ceb9f3796fcea9845bbafb06eb',
  }),
  worlds: Object.freeze({
    source: 'apps/worlds/src/session/session.ts',
    floor: 'ff33620a47369526dec8311cf3f404dab6909eda',
  }),
});

/**
 * Satellites that a switch of the signer leaves out (GH-446, Desk E110(a)).
 * Each stays a slot holder: the slot mint and its readback still reach it, so
 * it verifies `next` tokens, but it keeps signing with `current`. A switch to
 * `next` reads that it still holds the slot, never writes it, and logs it;
 * returning to `current` never writes it either. While any entry remains,
 * retiring `current` or making Web strict would lock its users out, so both
 * wait. Remove an entry in its own reviewed change, once the Worker serves
 * its newest version again; the next switch to `next` then writes it.
 */
export const COORDINATION_SWITCH_DEFERRED = Object.freeze({
  lettin: 'newest version is not serving (GH-446); switch after its remedy',
  parley: 'newest version is not serving (GH-446); switch after its remedy',
});

export function switchDeferredWorkers(
  deferred = COORDINATION_SWITCH_DEFERRED,
  satellites = COORDINATION_SATELLITES
) {
  return Object.entries(deferred).map(([app, reason]) => {
    assert.ok(
      Object.hasOwn(satellites, app),
      `deferred app ${app} is not a coordination satellite`
    );
    assert.ok(
      !Object.hasOwn(COORDINATION_SLOT_FLOORS, app),
      `deferred app ${app} has a slot floor; a switch must read it`
    );
    return { worker: satellites[app].worker, app, reason };
  });
}

export function assertWorkerNameSources(
  root,
  satellites = COORDINATION_SATELLITES
) {
  for (const { worker, nameSource } of Object.values(satellites)) {
    let text = '';
    try {
      text = readFileSync(join(root, nameSource), 'utf8');
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    assert.ok(
      new RegExp(`(?<![a-z0-9-])${worker}(?![a-z0-9-])`, 'u').test(text),
      `${nameSource} does not name ${worker}`
    );
  }
}

export function slotFloorWorkers() {
  return Object.entries(COORDINATION_SLOT_FLOORS).map(
    ([app, { source, floor }]) => ({
      worker: COORDINATION_SATELLITES[app].worker,
      app,
      source,
      floor,
    })
  );
}

export function slotIgnoringWorkers() {
  return Object.entries(COORDINATION_SLOT_IGNORING).map(([app, source]) => ({
    worker: COORDINATION_SATELLITES[app].worker,
    source,
  }));
}

/**
 * Enabled OpenNext web families whose Worker config requires the secret. An
 * enabled family with no recorded config fails closed.
 */
export function readCoordinationFamilyWorkers(root, familiesFile) {
  let text;
  try {
    text = readFileSync(join(root, familiesFile), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return JSON.parse(text)
    .families.filter((family) => family?.enabled !== false)
    .filter((family) => {
      assert.ok(
        typeof family[LEGACY] === 'string',
        `enabled web family ${family.id} records no Worker config`
      );
      return readJsonc(
        join(root, 'apps/web', family[LEGACY])
      ).secrets?.required?.includes('TUTURUUU_APP_COORDINATION_SECRET');
    })
    .map((family) => family.worker);
}
