// Publishes and withdraws Tuturuuu (Nightly) for three workflows of this
// repository. Nobody has a key: GitHub signs who calls, github-identity.mjs reads
// it, and this Worker alone writes to the bucket. README.md has the whole list of
// what it can do. It builds the lists itself, so a caller names only a version.
import { identityFor } from './github-identity.mjs';
import { complete, PART, part, start } from './parts.mjs';
import {
  ask,
  assertDay,
  fileOf,
  isVersion,
  offer,
  record,
  signedOf,
  stateOf,
  withdraw,
} from './publication.mjs';
import {
  answerWith,
  digestStream,
  need,
  readJson,
  stopSwitch,
} from './requests.mjs';

const STOP = 'scripts/desktop-nightly-release/stop.json';
/** The accounts vhpx and, for a run that another run has started, GitHub's own. */
const VHPX = '81307469';
const GITHUB = '41898282';

/** One workflow, one thing. A timer of GitHub starts none of them. */
export const WORKFLOWS = {
  'desktop-preview-release.yaml': { action: 'record', actors: [VHPX] },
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

const FILE = '/files/(?<version>[\\d.]+)/(?<kind>zip|dmg)';
const ROUTES = [
  ['POST', /^\/record\/(?<version>[\d.]+)$/u, 'record', 'record'],
  ['POST', new RegExp(`^${FILE}$`, 'u'), 'publish', 'start'],
  ['PUT', new RegExp(`^${FILE}/(?<number>[1-9]\\d?)$`, 'u'), 'publish', 'part'],
  ['POST', new RegExp(`^${FILE}/complete$`, 'u'), 'publish', 'complete'],
  ['POST', /^\/ask\/(?<version>[\d.]+)$/u, 'publish', 'ask'],
  ['POST', /^\/offer\/(?<version>[\d.]+)$/u, 'publish', 'offer'],
  ['POST', /^\/withdraw\/(?<version>[\d.]+)$/u, 'withdraw', 'withdraw'],
  ['GET', /^\/state$/u, null, 'state'],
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
    };
    if (operation === 'withdraw') return withdraw(bucket, version);
    if (operation === 'state') {
      const { latest, history } = await stateOf(bucket);
      return {
        action: identity.action,
        place,
        claims: identity.claims,
        stopped: await stopped(),
        latest,
        history,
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
    need(!(await stopped()), 423, 'stopped');
    if (operation === 'ask' || operation === 'offer')
      return (operation === 'ask' ? ask : offer)(
        context,
        version,
        await readJson(request, ['signing_run', 'hotfix', 'clock'])
      );
    const file = fileOf(await signedOf(bucket, version), kind);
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
};
