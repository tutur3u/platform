// Usage: fill.mjs one-off TOOLS CLAIM REVIEWER REVIEWER
//        fill.mjs recheck SIGNING_RUN TOOLS CLAIM REASON REVIEWER REVIEWER
//        fill.mjs publish SIGNING_RUN CHECKED_RUN|- TOOLS CLAIM WORKER
//        fill.mjs place SIGNING_RUN
//        fill.mjs delivery SIGNING_RUN CHECKED_RUN|- TOOLS
// Writes the exact text of one decision to standard output, and its SHA-256 and
// what the run needs to standard error. It reads what GitHub knows through `gh`,
// and the same code that later judges the text has to accept it first. It
// starts nothing and saves nothing: a person looks at the text, gives both
// names and puts it into its environment. `place` writes the inputs of
// `desktop-stable-place.yaml`, which compares them in the same way, and
// `delivery` what the check after the release expects of the website.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RULE } from '../desktop-idle/visibility.mjs';
import {
  decision,
  keys,
  PREVIOUS_VERSION,
  sources,
} from '../desktop-publish/approval.mjs';
import { checkReceipt, readBuild } from '../desktop-publish/proof.mjs';
import {
  LIMITS,
  RECHECK_LIMITS,
  RELEASE,
  requestFrom,
  SUCCESSOR,
} from './contract.mjs';
import { assertRelease } from '../desktop-delivery/lists.mjs';
import { engine } from './engine.mjs';
import { noticeHash } from './licences.mjs';
import { assertApproval, wanted } from './one-off.mjs';
import { assertRecheck, changedBetween } from './recheck.mjs';
import { APP_TREE, SOURCE } from './release-source.mjs';
import {
  assertSigned,
  assertSigner,
  recheckRuns,
  TRIALS,
} from './signed-run.mjs';

const MINUTE = 60_000;
/** A publication may start for this long, and has to end this long after. */
const START_MS = 45 * MINUTE;
const WORK_MS = 60 * MINUTE;

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
/** Whole seconds, as the approvals want it. */
const secondOf = (time) =>
  new Date(time).toISOString().replace(/\.\d{3}Z$/u, 'Z');
/** A repetition ends before the signed files go, with an hour for its receipt. */
function repeatUntil(deadline) {
  const close = Math.min(Date.parse(RECHECK_LIMITS.close), deadline);
  const last = Math.min(Date.parse(RECHECK_LIMITS.try), close - 60 * MINUTE);
  return { try: secondOf(last), close: secondOf(close) };
}
const reviewsOf = (reviewers, request, more = {}) =>
  reviewers.map((reviewer) => ({
    reviewer,
    source_sha: request.source,
    tools_sha: request.tools,
    result: 'yes',
    ...more,
  }));
const requestOf = ({ tools, claim }) =>
  requestFrom({
    RELEASE_CHANNEL: 'stable',
    RELEASE_PART: 'release',
    RELEASE_EXPECTED_SHA: tools,
    RELEASE_SOURCE_SHA: SOURCE,
    RELEASE_VERSION: RELEASE.version,
    RELEASE_BUILD: RELEASE.build,
    RELEASE_APPROVAL_ID: '0'.repeat(64),
    RELEASE_CLAIM_ID: claim,
  });

export function oneOffText({ tools, claim, reviewers }, now = Date.now()) {
  const request = requestOf({ tools, claim });
  const text = JSON.stringify({
    ...wanted(request),
    reviews: reviewsOf(reviewers, request),
    valid_from: secondOf(now),
    until: LIMITS,
  });
  assertApproval(text, { ...request, approval: sha256(text) }, 'make', now);
  return text;
}

/** `facts` are `signing`, `tools_changed`, `failed`, `earlier` and `deadline`. */
export function recheckText(
  { tools, claim, reason, reviewers, facts },
  now = Date.now(),
  pin = recordOf(facts.signing)
) {
  const request = {
    ...requestOf({ tools, claim }),
    signing: facts.signing.run,
  };
  const value = {
    ...{ schema: 1, kind: 'recheck', app: 'com.tuturuuu.desktop' },
    ...{ architecture: 'arm64', ...RELEASE, successor: SUCCESSOR },
    chat_rule: RULE,
    source_sha: request.source,
    tools_sha: request.tools,
    claim_id: request.claim,
    ...{ sign: false, publish: false },
    signing: facts.signing,
    tools_changed: facts.tools_changed,
    failed: facts.failed,
    reason,
    earlier: facts.earlier,
    valid_from: secondOf(now),
    until: repeatUntil(facts.deadline),
  };
  const reviews = reviewsOf(reviewers, request, {
    decision_sha256: sha256(JSON.stringify(value)),
  });
  const text = JSON.stringify({ ...value, reviews });
  assertRecheck(
    text,
    { ...request, approval: sha256(text) },
    'try',
    now + 1000,
    pin
  );
  return text;
}
/** What `RECORD` in `signed-run.mjs` has to be for this signing run. */
export const recordOf = (signing) =>
  sha256(JSON.stringify([SOURCE, signing, APP_TREE]));

/** `found` is what the signing run and its checks have said. */
function publicationOf({ tools, claim, worker, found }, now) {
  return {
    mode: 'publish',
    tools,
    claim,
    latest_start: new Date(now + START_MS).toISOString(),
    until: new Date(now + START_MS + WORK_MS).toISOString(),
    worker,
    ...(found.checked_run && { checked_run: found.checked_run }),
    keys,
    previous_version: PREVIOUS_VERSION,
    source_completed_at: found.source_completed_at,
    dispatch_sha: found.dispatch_sha,
    signing_sha: found.signing_sha,
    signing_claim: found.signing_claim,
    signing_approval: found.signing_approval,
    licence: {
      version: RELEASE.version,
      build: Number(RELEASE.build),
      app_commit: SOURCE,
      run_id: found.run_id,
      receipt_sha256: found.receipt_sha256,
      dmg_sha256: found.dmg_sha256,
      zip_sha256: found.zip_sha256,
      signed_engine_sha256: found.signed_engine_sha256,
      notice_text_sha256: noticeHash,
      source_files: sources,
    },
  };
}
export function publishText(given, now = Date.now()) {
  const text = JSON.stringify(publicationOf(given, now));
  const { tools, claim, found } = given;
  decision(
    text,
    {
      approval: sha256(text),
      tools,
      claim,
      run: found.run_id,
      checked_run: found.checked_run,
      mode: 'publish',
    },
    now
  );
  return text;
}

/** One value that a log says, however often, and never two different ones. */
export function saidIn(log, name) {
  const found = new Set(
    [
      ...log.matchAll(new RegExp(`\\b${name}:? ([a-f0-9]{40,64})\\b`, 'gu')),
    ].map(([, value]) => value)
  );
  assert.equal(found.size, 1, `The log does not say one ${name}`);
  return [...found][0];
}

const api = (path) =>
  execFileSync('gh', ['api', `repos/tutur3u/platform/${path}`], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
const read = async (path) => JSON.parse(api(path));

/** The run that signed, by its own words and its own list of files. */
async function signingOf(run) {
  const path = `actions/runs/${run}`;
  const [found, jobs, files] = await Promise.all(
    ['', '/jobs?per_page=100', '/artifacts?per_page=100'].map((more) =>
      read(path + more)
    )
  );
  const claim = assertSigner(found, jobs, run, SOURCE);
  const made = ['release', 'successor'].map((part) => {
    const name = `stable-candidate-${part}-${run}`;
    return [part, files.artifacts.find((one) => one.name === name)];
  });
  const logs = jobs.jobs
    .filter(({ name }) => name.startsWith('Sign and notarize'))
    .map(({ id }) => api(`actions/jobs/${id}/logs`))
    .join('\n');
  const signing = {
    run: String(found.id),
    dispatch_sha: found.head_sha,
    tools_sha: saidIn(logs, 'RELEASE_EXPECTED_SHA'),
    claim_id: claim,
    approval_id: saidIn(logs, 'RELEASE_APPROVAL_ID'),
    files: Object.fromEntries(
      made.map(([part, file]) => [
        part,
        {
          id: String(file?.id),
          tar: saidIn(logs, `${part}_tar`),
          sealed: saidIn(logs, `${part}_sealed`),
        },
      ])
    ),
  };
  const gone = Math.min(
    ...made.map(([, file]) => Date.parse(file?.expires_at))
  );
  return { found, jobs, signing, gone };
}

async function factsFor(run, tools) {
  const { found, jobs, signing, gone } = await signingOf(run);
  const { failed, deadline: kept } = assertSigned(found, jobs, {
    ...{ id: run, dispatch: signing.dispatch_sha, ...RELEASE },
    ...{ claim: signing.claim_id, source: SOURCE },
  });
  const earlier = (await recheckRuns(run, read)).map(({ id, conclusion }) => ({
    run: String(id),
    conclusion,
  }));
  const tools_changed = await changedBetween(
    signing.tools_sha,
    tools,
    read,
    run,
    { run: null, files: {} }
  );
  const deadline = Math.min(kept, gone);
  return { signing, failed, earlier, tools_changed, deadline };
}

/** The sums that a trial of a public version has said about what it opened. */
async function sumsIn(run) {
  const { jobs } = await read(`actions/runs/${run}/jobs?per_page=100`);
  const trial = jobs.find(({ name }) => name === TRIALS[0]);
  const log = api(`actions/jobs/${trial.id}/logs`);
  return Object.fromEntries(
    ['dmg_sha256', 'zip_sha256', 'signed_engine_sha256'].map((name) => [
      name,
      saidIn(log, name),
    ])
  );
}

async function foundFor(run, checked) {
  const { found, signing } = await signingOf(run);
  const last = checked ?? run;
  const sums = await sumsIn(last);
  const temp = mkdtempSync(join(tmpdir(), 'stable-receipt-'));
  try {
    execFileSync('gh', [
      ...['run', 'download', last, '--repo', 'tutur3u/platform'],
      ...['--name', `stable-receipt-${last}`, '--dir', temp],
    ]);
    const receipt = readFileSync(join(temp, 'stable-receipt.json'));
    return {
      receipt,
      found: {
        run_id: run,
        ...(checked && { checked_run: checked }),
        source_completed_at: new Date(found.updated_at).toISOString(),
        dispatch_sha: signing.dispatch_sha,
        signing_sha: signing.tools_sha,
        signing_claim: signing.claim_id,
        signing_approval: signing.approval_id,
        receipt_sha256: sha256(receipt),
        ...sums,
      },
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The same look at the run and its receipt as the publication takes. */
async function provenFor(run, checked) {
  const { receipt, found } = await foundFor(
    run,
    checked === '-' ? undefined : checked
  );
  const value = publicationOf({ found }, Date.now());
  checkReceipt(receipt, value, await readBuild(value, read));
  return found;
}

const modes = {
  async 'one-off'([tools, claim, ...reviewers]) {
    assert.equal(reviewers.length, 2, 'Two reviewers are required');
    return { text: oneOffText({ tools, claim, reviewers }), notes: [] };
  },
  async recheck([run, tools, claim, reason, ...reviewers]) {
    assert.equal(reviewers.length, 2, 'Two reviewers are required');
    const facts = await factsFor(run, tools);
    const text = recheckText({ tools, claim, reason, reviewers, facts });
    return {
      text,
      notes: [
        `RECORD in signed-run.mjs of the tools: ${recordOf(facts.signing)}`,
        `Failed there: ${facts.failed.join(', ')}`,
        `Changed since: ${facts.tools_changed.join(', ') || 'nothing'}`,
      ],
    };
  },
  async publish([run, checked, tools, claim, worker, ...rest]) {
    assert.equal(rest.length, 0, 'Unknown word');
    const found = await provenFor(run, checked);
    const text = publishText({ tools, claim, worker, found });
    return { text, notes: [`Start before ${JSON.parse(text).latest_start}`] };
  },
  async place([run, ...rest]) {
    assert.equal(rest.length, 0, 'Unknown word');
    const { release, successor } = (await signingOf(run)).signing.files;
    const inputs = {
      source_sha: SOURCE,
      signing_run: run,
      release_id: release.id,
      release_tar: release.tar,
      release_sealed: release.sealed,
      successor_id: successor.id,
      successor_tar: successor.tar,
      successor_sealed: successor.sealed,
    };
    return { text: JSON.stringify(inputs), notes: [] };
  },
  async delivery([run, checked, tools, ...rest]) {
    assert.equal(rest.length, 0, 'Unknown word');
    const found = await provenFor(run, checked);
    const release = assertRelease({
      channel: 'stable',
      os: 'macos',
      arch: 'arm64',
      ...RELEASE,
      sha: SOURCE,
      signingRun: run,
      engineSha256: engine.sha256,
      signedEngineSha256: found.signed_engine_sha256,
      imageSha256: found.dmg_sha256,
      zipSha256: found.zip_sha256,
      tools,
    });
    return { text: `${JSON.stringify(release, null, 2)}\n`, notes: [] };
  },
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, ...words] = process.argv.slice(2);
  assert.ok(Object.hasOwn(modes, mode ?? ''), 'Unknown word');
  const { text, notes } = await modes[mode](words);
  process.stdout.write(text);
  console.error([`SHA-256 ${sha256(text)}`, ...notes].join('\n'));
}
