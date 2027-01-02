// Publishes and withdraws Tuturuuu for three workflows of this repository. Nobody
// has a key: GitHub signs who calls, and this Worker alone writes to the bucket.
// README.md has the whole list of what it can do. It has its own name, bucket,
// tokens and rules, so nothing of Nightly's gateway can reach it.
import { identityFor } from '../desktop-nightly-gateway/github-identity.mjs';
import {
  complete,
  PART,
  part,
  start,
} from '../desktop-nightly-gateway/parts.mjs';
import {
  answerWith,
  digestStream,
  MAIN,
  need,
  readJson,
  readPublic,
} from '../desktop-nightly-gateway/requests.mjs';
import {
  ask,
  fileOf,
  isVersion,
  offer,
  record,
  signedOf,
  stateOf,
  withdraw,
} from './publication.mjs';

const RULE = `${MAIN}scripts/desktop-stable/weekly/rule.json`;
const NIGHTLY = 'https://tuturuuu.com/desktop/nightly/history.json';
/** The accounts vhpx and, for a run that another run has started, GitHub's own. */
const VHPX = '81307469';
const GITHUB = '41898282';

/** One workflow, one thing. */
export const WORKFLOWS = {
  'desktop-stable-promotion.yaml': {
    action: 'record',
    // Who stands behind a timer of GitHub depends on the last change of its file.
    events: ['schedule', 'workflow_dispatch'],
  },
  'desktop-stable-offer.yaml': { action: 'publish', actors: [VHPX, GITHUB] },
  'desktop-stable-withdraw.yaml': {
    action: 'withdraw',
    actors: [VHPX, GITHUB],
  },
};

/** The test Worker has a bucket that nobody downloads from, and tokens of its own. */
export const PLACES = {
  stable: { binding: 'STABLE', audience: 'tuturuuu-desktop-stable-publish' },
  test: {
    binding: 'STABLE_TEST',
    audience: 'tuturuuu-desktop-stable-publish-test',
  },
};

const V = '(?<version>[\\d.]+)';
const FILE = `/files/${V}/(?<kind>zip|dmg)`;
const at = (path) => new RegExp(`^${path}$`, 'u');
const ROUTES = [
  ['POST', at(`/record/${V}`), 'record', 'record'],
  ['POST', at(FILE), 'publish', 'start'],
  ['PUT', at(`${FILE}/(?<number>[1-9]\\d?)`), 'publish', 'part'],
  ['POST', at(`${FILE}/complete`), 'publish', 'complete'],
  ['POST', at(`/ask/${V}`), 'publish', 'ask'],
  ['POST', at(`/offer/${V}`), 'publish', 'offer'],
  ['POST', at(`/withdraw/${V}`), 'withdraw', 'withdraw'],
  ['GET', at('/state'), null, 'state'],
];
const RECORD = [
  ...['schema', 'app', 'kind', 'version', 'build', 'source'],
  ...['nightly', 'macos', 'zip', 'dmg'],
];

/** The bucket and everything that is not in this folder come from outside. */
export function gateway({
  bucket,
  place = 'stable',
  identify = identityFor({
    audience: PLACES[place].audience,
    environment: 'desktop-stable-publish',
    workflows: WORKFLOWS,
  }),
  readRule = () => readPublic(RULE),
  readNightly = () => readPublic(NIGHTLY),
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
      ...{ bucket, now, digestOf, partSize, readRule, readNightly },
      ...{ run: identity.run, tools: identity.tools, event: identity.event },
    };
    if (operation === 'withdraw') return withdraw(bucket, version);
    if (operation === 'state') {
      const { seen, ...state } = await stateOf(bucket);
      return {
        ...{ action: identity.action, place, claims: identity.claims },
        stopped: (await readRule()).stop !== false,
        isDone: seen.length === 1,
        ...state,
      };
    }
    if (operation === 'record') {
      const made = await readJson(request, [
        ...RECORD,
        ...(isTest ? ['event'] : []),
      ]);
      // A proof stands for a run of the timer, which nobody can start.
      if (isTest) context.event = made.event ?? context.event;
      return record(context, version, made);
    }
    need((await readRule()).stop === false, 423, 'stopped');
    if (operation === 'ask' || operation === 'offer')
      return (operation === 'ask' ? ask : offer)(
        context,
        version,
        await readJson(request, ['signing_run', 'clock'])
      );
    const signing = request.headers.get('X-Signing-Run') ?? '';
    const file = fileOf(await signedOf(bucket, version, signing), kind);
    if (operation === 'start') return start(context, file, request);
    if (operation === 'part') return part(context, file, number, request);
    return complete(context, file, request);
  }

  return {
    fetch: answerWith({
      event: 'stable-publication',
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
