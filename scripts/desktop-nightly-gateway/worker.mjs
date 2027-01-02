// Publishes and withdraws Tuturuuu (Nightly) for three workflows of this
// repository. Nobody has a key: GitHub signs who calls, github-identity.mjs reads
// it, and this Worker alone writes to the bucket. README.md has the whole list of
// what it can do. It builds the lists itself, so a caller names only a version.
// Its timer pauses an offer that nobody has confirmed.
import { APPROVED } from './approved.mjs';
import { identityFor } from './github-identity.mjs';
import { assertOffersGoOn, OFFERS_END } from './offers-end.mjs';
import { complete, PART, part, start } from './parts.mjs';
import {
  ask,
  assertDay,
  confirm,
  copyOf,
  fileOf,
  isVersion,
  offer,
  pauseUnproven,
  record,
  signedOf,
  stateOf,
  stop,
  withdraw,
} from './publication.mjs';
import {
  answerWith,
  digestStream,
  need,
  readJson,
  stopSwitch,
  wantedIn,
} from './requests.mjs';
import { toolsCheck } from './tools.mjs';

const STOP = 'scripts/desktop-nightly-release/stop.json';
/** The accounts vhpx and, for a run that another run has started, GitHub's own. */
const VHPX = '81307469';
const GITHUB = '41898282';

/** One workflow, one thing. A timer of GitHub starts none of them. */
export const WORKFLOWS = {
  // The schedule starts the signing as GitHub. Whether such a start is valid is for
  // the signing run itself to decide, and approved.mjs holds the checksum of that.
  'desktop-preview-release.yaml': { action: 'record', actors: [VHPX, GITHUB] },
  'desktop-nightly-promotion.yaml': { action: 'publish', actors: [VHPX] },
  // Also started by the daily run itself, when a check after the offer is red.
  'desktop-nightly-withdraw.yaml': {
    action: 'withdraw',
    actors: [VHPX, GITHUB],
  },
};

/** The test Worker has a bucket that nobody downloads from, and tokens of its own. */
export const PLACES = {
  nightly: { binding: 'NIGHTLY', audience: 'tuturuuu-desktop-nightly-publish' },
  test: {
    binding: 'NIGHTLY_TEST',
    audience: 'tuturuuu-desktop-nightly-publish-test',
  },
};

/** One for all requests, so a commit that was compared is not read again. */
const SIGNING_TOOLS = toolsCheck(APPROVED);
const OFFERING_TOOLS = toolsCheck(APPROVED, { part: 'offering' });

const FILE = '/files/(?<version>[\\d.]+)/(?<kind>zip|dmg)';
const ROUTES = [
  ['POST', /^\/record\/(?<version>[\d.]+)$/u, 'record', 'record'],
  ['POST', new RegExp(`^${FILE}$`, 'u'), 'publish', 'start'],
  ['PUT', new RegExp(`^${FILE}/(?<number>[1-9]\\d?)$`, 'u'), 'publish', 'part'],
  ['POST', new RegExp(`^${FILE}/complete$`, 'u'), 'publish', 'complete'],
  ['POST', /^\/ask\/(?<version>[\d.]+)$/u, 'publish', 'ask'],
  ['POST', /^\/offer\/(?<version>[\d.]+)$/u, 'publish', 'offer'],
  ['POST', /^\/confirm\/(?<version>[\d.]+)$/u, 'publish', 'confirm'],
  ['POST', /^\/stop$/u, 'withdraw', 'stop'],
  ['POST', /^\/withdraw\/(?<version>[\d.]+)$/u, 'withdraw', 'withdraw'],
  ['GET', /^\/state$/u, null, 'state'],
  ['GET', /^\/copy$/u, null, 'copy'],
];

/** The bucket and everything that is not in this folder come from outside. */
export function gateway({
  bucket,
  place = 'nightly',
  identify = identityFor({
    audience: PLACES[place].audience,
    environment: 'desktop-nightly-publish',
    workflows: WORKFLOWS,
  }),
  stopped = stopSwitch(STOP),
  assertTools = SIGNING_TOOLS,
  assertOffering = OFFERING_TOOLS,
  offersEnd = OFFERS_END,
  digestOf = digestStream,
  partSize = PART,
  now = Date.now,
  log = console.info,
}) {
  const isTest = place === 'test';
  /** proof.mjs runs in the workflow that withdraws, and tries every step. */
  const mayDo = (identity, action) =>
    identity.action === action || (isTest && identity.action === 'withdraw');

  async function run(request, route) {
    const identity = await identify(request.headers.get('Authorization')).catch(
      () => null
    );
    need(identity, 401, 'identity');
    route.run = identity.run;
    const { action, operation, version, kind, number } = route;
    need(!action || mayDo(identity, action), 403, 'action');
    const context = {
      ...{ bucket, stopped, now, digestOf, partSize },
      run: identity.run,
      tools: identity.tools,
      // A proof signs nothing, so there are no tools to compare.
      assertTools: isTest ? async () => {} : assertTools,
      offersEnd: isTest ? Infinity : offersEnd,
    };
    if (operation === 'withdraw') return withdraw(bucket, version, now);
    if (operation === 'stop') return stop(context);
    // What checks and offers a build was read as well, not only what signs it. A part
    // comes after a start that was compared.
    if (action === 'publish' && operation !== 'part' && !isTest)
      await assertOffering({ tools: identity.tools });
    // Also while publishing is stopped: it only says that the offer works.
    if (operation === 'confirm') return confirm(context, version);
    if (operation === 'copy') return copyOf(context);
    if (operation === 'state') {
      const { latest, history, unproven, ...state } = await stateOf(bucket);
      return {
        action: identity.action,
        place,
        claims: identity.claims,
        stopped: Boolean(state.stopped) || (await stopped()),
        latest,
        history,
        unproven: unproven ?? null,
      };
    }
    if (operation === 'record')
      return record(
        context,
        version,
        await readJson(request, [
          ...['schema', 'app', 'version', 'build', 'source'],
          ...['macos', 'zip', 'dmg', 'news'],
        ])
      );
    assertDay(version, now());
    assertOffersGoOn(now(), context.offersEnd);
    need(!(await stopped()), 423, 'stopped');
    if (operation === 'ask' || operation === 'offer')
      return (operation === 'ask' ? ask : offer)(
        context,
        version,
        await readJson(request, ['signing_run', 'hotfix', 'clock'])
      );
    const file = fileOf(await signedOf(bucket, version), kind);
    // A file is public as soon as it is complete, so the same question comes first.
    if (operation !== 'part') await ask(context, version, wantedIn(request));
    if (operation === 'start') return start(context, file, request);
    if (operation === 'part') return part(context, file, number, request);
    return complete(context, file, request);
  }

  return {
    fetch: answerWith({
      event: 'nightly-publication',
      routes: ROUTES,
      isVersion,
      run,
      log,
    }),
    async scheduled() {
      const { paused } = await pauseUnproven({ bucket, now });
      if (paused)
        log(
          JSON.stringify({
            event: 'nightly-publication',
            operation: 'unproven',
            version: paused,
          })
        );
    },
  };
}

/** Exactly one bucket. A Worker with both, or none, does nothing. */
export function placeOf(env) {
  const found = Object.keys(PLACES).filter((name) => env[PLACES[name].binding]);
  return found.length === 1 ? found[0] : null;
}

export default {
  async fetch(request, env) {
    const place = placeOf(env);
    if (!place) return new Response(null, { status: 503 });
    return gateway({ bucket: env[PLACES[place].binding], place }).fetch(
      request
    );
  },
  async scheduled(_, env) {
    const place = placeOf(env);
    if (place)
      await gateway({ bucket: env[PLACES[place].binding], place }).scheduled();
  },
};
