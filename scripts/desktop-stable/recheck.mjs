// Usage: recheck.mjs admit | approve | recheck try | finish
//        recheck.mjs run try -- PROGRAM WORDS...
// Decides whether one dispatched run may try the locked files of a failed check
// once more. It signs, builds and publishes nothing. `one-off.mjs` decides about
// the signing itself, and `signed-run.mjs` says which runs count.
//
// The approval is a text of its own, `RELEASE_RECHECK`. It names the run that
// signed, both files and their sums, the failed trials, a reason, prior runs
// and the scripts that differ. The dispatch gate checks the signing record
// against its pin and the runs, files and changed paths against GitHub.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { RULE } from '../desktop-idle/visibility.mjs';
import { ask, assertNotPublic } from './not-public.mjs';
import {
  RECHECK_LIMITS,
  RELEASE,
  requestFrom,
  SUCCESSOR,
} from './contract.mjs';
import {
  assertClaim,
  assertEnvironments,
  assertReviews,
  get,
  runUntil,
  timeOf,
} from './one-off.mjs';
import {
  assertFiles,
  assertRecord,
  assertTrials,
  assertSigned,
  earlierThan,
  RECHECK,
  recheckTitle,
} from './signed-run.mjs';

const HASH = /^[a-f0-9]{64}$/u;
const SHA = /^[a-f0-9]{40}$/u;
const NUMBER = /^[1-9]\d*$/u;
/** All that a check needs, and the receipt after it. */
export const NEEDED_MS = 150 * 60 * 1000;
/** What a repeated check has to have passed before there is a receipt. */
export const RECHECKS = ['admit', 'approve', 'permit', 'upgrade', 'idle'];
/** Where the scripts of a check are, with all that they load. */
const FOLDERS = /^(?:desktop-[a-z]+|lumen-packs)\//u;
/** What says which app this is and who can open it. This never changes. */
export const FIXED = [
  'desktop-canary/ci-pin.mjs',
  'desktop-canary/ci-transport.mjs',
  'desktop-canary/engine-notices.txt.br',
  'desktop-canary/licences.mjs',
  'desktop-deployment/macos-bundle.mjs',
  'desktop-nightly/release-files.mjs',
  ...[
    'app-tree.mjs',
    'check.agepub',
    'engine-identity.mjs',
    'engine-pin.mjs',
    'engine.mjs',
    'handover.agepub',
    'inspect.mjs',
    'licences.mjs',
    'launch-guard.mjs',
    'release-source.json',
    'release-source.mjs',
    'transport.mjs',
  ].map((name) => `desktop-stable/${name}`),
];
/**
 * Repeating the trials of this one signing run, and of no other, may use newer
 * forms of two files of `FIXED`: from exactly the first sum to exactly the
 * second. Both hold Canary's private engine and how Canary opens it. Stable uses
 * only `recipient` and the pinned age of them, which are the same in both forms.
 */
export const REPLACED = {
  run: '52996230036',
  files: {
    'desktop-canary/ci-pin.mjs': [
      '100644 cf75762995b18283cb9679721feaab7736023e2e',
      '100644 ba60e193a41a2aad0616b0a914073b47ceb7b6e5',
    ],
    'desktop-canary/ci-transport.mjs': [
      '100644 8422d26fc9d053457a54cdbb446bafbe1266baf2',
      '100644 f523ba75eaf739f0f6cd6a73266d35a953bdd7b3',
    ],
  },
};

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const isIn = (pattern, value) =>
  assert.ok(typeof value === 'string' && pattern.test(value), 'Invalid value');

export function recheckFrom(env) {
  const request = requestFrom({ ...env, RELEASE_PART: 'release' });
  isIn(HASH, request.approval);
  isIn(NUMBER, env.SIGNING_RUN);
  isIn(NUMBER, env.GITHUB_RUN_ID);
  isIn(SHA, env.GITHUB_SHA);
  assert.notEqual(env.SIGNING_RUN, env.GITHUB_RUN_ID);
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  return { ...request, signing: env.SIGNING_RUN };
}

/** Validate the exact decision before applying its time limits. */
function readRecheck(text, request, pin) {
  assert.equal(sha256(text ?? ''), request.approval, 'Another approval');
  const value = JSON.parse(text);
  assert.equal(JSON.stringify(value), text, 'Expected compact JSON');
  const { signing, tools_changed, failed, reason, earlier } = value;
  const { reviews, valid_from: from, until } = value;
  assert.deepEqual(
    value,
    {
      ...{ schema: 1, kind: 'recheck', app: 'com.tuturuuu.desktop' },
      ...{ architecture: 'arm64', ...RELEASE, successor: SUCCESSOR },
      chat_rule: RULE,
      source_sha: request.source,
      tools_sha: request.tools,
      claim_id: request.claim,
      ...{ sign: false, publish: false },
      ...{ signing, tools_changed, failed, reason, earlier },
      ...{ reviews, valid_from: from, until },
    },
    'The approval is for something else'
  );
  const { run, dispatch_sha, tools_sha, claim_id, approval_id, files } =
    signing ?? {};
  assert.deepEqual(
    signing,
    { run, dispatch_sha, tools_sha, claim_id, approval_id, files },
    'The run that signed is missing'
  );
  assert.equal(run, request.signing, 'The approval is for another run');
  for (const sha of [dispatch_sha, tools_sha]) isIn(SHA, sha);
  isIn(HASH, approval_id);
  assert.notEqual(claim_id, request.claim);
  assertRecord(request.source, signing, pin);
  assert.deepEqual(Object.keys(files ?? {}), ['release', 'successor']);
  for (const file of Object.values(files)) {
    assert.deepEqual(Object.keys(file), ['id', 'tar', 'sealed']);
    isIn(NUMBER, file.id);
    for (const sum of [file.tar, file.sealed]) isIn(HASH, sum);
  }
  for (const list of [tools_changed, failed, earlier])
    assert.ok(Array.isArray(list), 'A list is missing');
  // Reviewers assess the cause. The receipt binds the exact approval hash.
  isIn(/^\S.{18,498}\S$/u, reason);
  if (earlier.length)
    assert.ok(
      reason.includes(earlier.at(-1).run),
      'Explain the last failed repetition'
    );
  const { reviews: votes, ...decision } = value;
  const expected = sha256(JSON.stringify(decision));
  assert.ok(Array.isArray(votes), 'Missing reviews');
  assertReviews(
    votes.map(({ decision_sha256, ...review }) => {
      assert.equal(
        decision_sha256,
        expected,
        'A review names another decision'
      );
      return review;
    }),
    request
  );
  assert.deepEqual(Object.keys(until ?? {}), Object.keys(RECHECK_LIMITS));
  const times = [from, ...Object.values(until)].map(timeOf);
  assert.ok(
    times.every((time, index) => index === 0 || times[index - 1] <= time),
    'The limits are in another order'
  );
  for (const name of Object.keys(RECHECK_LIMITS))
    assert.ok(
      timeOf(until[name]) <= timeOf(RECHECK_LIMITS[name]),
      'Beyond the repeat window'
    );
  return value;
}

export function assertRecheck(text, request, limit, now = Date.now(), pin) {
  assert.ok(Object.hasOwn(RECHECK_LIMITS, limit ?? ''), 'Unknown limit');
  const value = readRecheck(text, request, pin);
  const { valid_from: from, until } = value;
  const end = timeOf(until[limit]);
  assert.ok(timeOf(from) <= now, 'The approval does not hold yet');
  assert.ok(now < end, 'The approval has ended');
  return { value, end };
}

/** The files below `scripts` that a check may load, with their sums. */
async function scriptsAt(commit, read) {
  const { tree: root } = await read(`git/trees/${commit}`);
  const folder = root?.find(({ path }) => path === 'scripts');
  assert.equal(folder?.type, 'tree', 'The scripts are not there');
  const { tree, truncated } = await read(`git/trees/${folder.sha}?recursive=1`);
  assert.equal(truncated, false, 'The list of scripts is incomplete');
  return new Map(
    tree
      .filter(({ path, type }) => type !== 'tree' && FOLDERS.test(path))
      .map(({ path, sha, mode }) => [path, `${mode} ${sha}`])
  );
}
/** Every script that is new, gone or different, so none changes unnoticed. */
export async function changedBetween(older, newer, read, run, replaced) {
  const forms = run === replaced.run ? replaced.files : {};
  const isReplaced = (path) =>
    Object.hasOwn(forms, path) &&
    before.get(path) === forms[path][0] &&
    after.get(path) === forms[path][1];
  const [before, after] = [
    await scriptsAt(older, read),
    await scriptsAt(newer, read),
  ];
  for (const path of FIXED)
    assert.ok(before.has(path), `${path} was not there before`);
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .sort();
  for (const path of FIXED)
    assert.ok(
      !changed.includes(path) || isReplaced(path),
      `${path} may not change`
    );
  return changed;
}

/** Compares the approval with GitHub. Returns when the files have to be gone. */
export async function assertFacts(
  value,
  request,
  own,
  read,
  replaced = REPLACED
) {
  const { signing, tools_changed, failed, earlier, until } = value;
  const path = `actions/runs/${signing.run}`;
  const found = assertSigned(
    await read(path),
    await read(`${path}/jobs?per_page=100`),
    {
      ...{ id: signing.run, dispatch: signing.dispatch_sha },
      ...{ version: request.version, build: request.build },
      ...{ claim: signing.claim_id, source: request.source },
    }
  );
  assert.deepEqual(failed, found.failed, 'Other checks failed there');
  const files = await read(`${path}/artifacts?per_page=100`);
  const end = assertFiles(files, signing.run, signing.files);
  const deadline = Math.min(found.deadline, end);
  assert.ok(timeOf(until.close) <= deadline, 'The files are gone before that');
  assert.deepEqual(
    earlier,
    await earlierThan(own, signing.run, read),
    'The earlier repetitions are others'
  );
  assert.deepEqual(
    tools_changed,
    await changedBetween(
      signing.tools_sha,
      request.tools,
      read,
      signing.run,
      replaced
    ),
    'Other scripts have changed'
  );
  return { deadline, results: found.results };
}

/** Fails unless every one of these jobs passed. */
export function assertRechecksPassed(results) {
  const said = JSON.parse(results ?? '{}');
  for (const name of RECHECKS)
    assert.equal(said[name], 'success', `${name} did not pass`);
}

const MODES = { admit: 'try', approve: 'try', finish: 'close' };

export async function decide(
  mode,
  env,
  {
    limit = MODES[mode],
    read = get,
    website = ask,
    now = Date.now,
    pin,
    replaced,
  } = {}
) {
  assert.ok([...Object.keys(MODES), 'recheck'].includes(mode), 'Unknown word');
  assert.ok(Object.hasOwn(RECHECK_LIMITS, limit ?? ''), 'Unknown limit');
  const request = recheckFrom(env);
  const look = () => {
    assert.ok(now() < timeOf(RECHECK_LIMITS[limit]), 'The time is over');
    if (mode === 'admit') return null;
    return assertRecheck(env.RELEASE_RECHECK, request, limit, now(), pin);
  };
  const approved = look();
  if (mode === 'finish') assertRechecksPassed(env.JOB_RESULTS);
  await assertEnvironments(read);
  await assertClaim(request, env, read, {
    workflow: RECHECK.split('/').at(-1),
    title: recheckTitle(request),
  });
  if (!approved) {
    look();
    return null;
  }
  if (mode === 'finish') {
    assertTrials(
      env.GITHUB_RUN_ID,
      env.GITHUB_SHA,
      await read(`actions/runs/${env.GITHUB_RUN_ID}/jobs?per_page=100`)
    );
    await assertNotPublic(website);
  }
  const { value } = approved;
  const facts = await assertFacts(
    value,
    request,
    env.GITHUB_RUN_ID,
    read,
    replaced
  );
  if (mode === 'approve')
    assert.ok(
      timeOf(value.until.try) - now() >= NEEDED_MS,
      'Too little time is left'
    );
  // The checks may take time. The approval must still hold afterwards.
  look();
  return { value, ...facts };
}

export function assertOpening(command, env, files) {
  const part = ['release', 'successor'].find(
    (name) => command.at(-1) === `open-${name}`
  );
  if (!part) {
    assert.ok(!Object.hasOwn(env, 'STABLE_CHECK_AGE_KEY'));
    return;
  }
  assert.deepEqual(command, [
    'node',
    'tools/scripts/desktop-stable/transport.mjs',
    `open-${part}`,
  ]);
  const name = part.toUpperCase();
  assert.equal(env[`${name}_TAR_SHA256`], files[part].tar);
  assert.equal(env[`${name}_SEALED_SHA256`], files[part].sealed);
}

async function runLimited([limit, separator, ...command], env) {
  assert.equal(separator, '--', 'Unknown word');
  const { RELEASE_RECHECK: text, GH_TOKEN: _token, ...rest } = env;
  const { value, end } = assertRecheck(text, recheckFrom(env), limit);
  assertOpening(command, rest, value.signing.files);
  await runUntil(end, command, rest);
}

/** What the later jobs need of it. None of this is a secret. */
export function outputsOf(text, { value, deadline }) {
  const { release, successor } = value.signing.files;
  return {
    text,
    deadline,
    release_id: release.id,
    successor_id: successor.id,
    release_tar: release.tar,
    release_sealed: release.sealed,
    successor_tar: successor.tar,
    successor_sealed: successor.sealed,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === 'run') await runLimited(rest, process.env);
  else {
    const [limit, ...more] = mode === 'recheck' ? rest : [MODES[mode], ...rest];
    assert.equal(more.length, 0, 'Unknown word');
    const found = await decide(mode, process.env, { limit });
    if (mode === 'approve')
      for (const [name, one] of Object.entries(
        outputsOf(process.env.RELEASE_RECHECK, found)
      ))
        appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${one}\n`);
    console.log(`PASS ${mode}`);
  }
}
