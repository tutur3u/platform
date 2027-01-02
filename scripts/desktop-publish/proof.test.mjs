import assert from 'node:assert/strict';
import { sourceTest as test } from '../desktop-stable/app-fixture.mjs';
import { readFileSync } from 'node:fs';
import { CHECKS } from '../desktop-stable/contract.mjs';
import { receiptFrom } from '../desktop-stable/receipt.mjs';
import {
  checkOpened,
  checkPublic,
  checkSources,
  decision,
  digest,
  keys,
  source as named,
  sources,
} from './approval.mjs';
import { checkBuild, checkReceipt } from './proof.mjs';
import { restore } from './state.mjs';

/** The tests that need the named commit are skipped while there is none. */
const source = named ?? 'f'.repeat(40);
const now = Date.parse('2026-12-29T16:00:00.000Z');
const hash = digest('sample');
const tools = 'b'.repeat(40);
const claim = 'sample-approval';
const signing_claim = 'sample-signing';
const run = '123';
const worker = '00000000-0000-0000-0000-000000000001';
const until = new Date(now + 3600000).toISOString();
const time = new Date(now - 1000).toISOString();
const receipt = receiptFrom({
  RELEASE_CHANNEL: 'stable',
  RELEASE_EXPECTED_SHA: tools,
  RELEASE_SOURCE_SHA: source,
  RELEASE_VERSION: '1.1.2',
  RELEASE_BUILD: '10102',
  RELEASE_APPROVAL_ID: hash,
  RELEASE_CLAIM_ID: signing_claim,
  GITHUB_RUN_ID: run,
  RELEASE_TAR_SHA256: hash,
  RELEASE_SEALED_SHA256: hash,
  SUCCESSOR_TAR_SHA256: hash,
  SUCCESSOR_SEALED_SHA256: hash,
  JOB_RESULTS: JSON.stringify(
    Object.fromEntries(CHECKS.map((name) => [name, 'success']))
  ),
});
const bytes = Buffer.from(JSON.stringify(receipt));
const licence = {
  version: '1.1.2',
  build: 10102,
  app_commit: source,
  run_id: run,
  receipt_sha256: digest(bytes),
  dmg_sha256: hash,
  zip_sha256: hash,
  signed_engine_sha256: hash,
  notice_text_sha256:
    'c3b9bc12be86e96f33e788d899dc86d126de969756bdee0ef09bf0b1045f2c8f',
  source_files: sources,
};
const value = {
  mode: 'publish',
  tools,
  claim,
  latest_start: new Date(now + 1000).toISOString(),
  previous_version: '1.1.1',
  until,
  worker,
  keys,
  source_completed_at: time,
  signing_sha: tools,
  dispatch_sha: tools,
  signing_claim,
  signing_approval: hash,
  licence,
};
function read(input, overrides = {}) {
  const text = JSON.stringify(input);
  return decision(
    text,
    {
      approval: digest(text),
      tools,
      claim,
      run,
      mode: 'publish',
      ...overrides,
    },
    now
  );
}
test('a decision binds the complete inventory and run', () => {
  assert.deepEqual(read(value), value);
  for (const change of [
    (v) => delete v.licence,
    (v) => (v.licence.approved_by = 'anybody'),
    (v) => (v.source_completed_at = new Date(now + 1).toISOString()),
    (v) => v.licence.source_files.pop(),
    (v) => v.licence.source_files.push(sources[0]),
    (v) => v.licence.source_files[0].size++,
    (v) => (v.licence.source_files[1].sha256 = hash),
    (v) => v.keys.pop(),
    (v) => (v.until = time),
    (v) => (v.licence.build = 10199),
    (v) => (v.licence.app_commit = tools),
    (v) => (v.licence.run_id = '124'),
    (v) => (v.other = true),
  ]) {
    const copy = structuredClone(value);
    change(copy);
    assert.throws(() => read(copy));
  }
  for (const invalid of [
    { approval: hash },
    { tools: source },
    { claim: 'another-claim' },
    { mode: 'rollback' },
    { run: '124' },
  ])
    assert.throws(() => read(value, invalid));
});
test('a decision is judged by the clock of this Mac', () => {
  const soon = new Date(Date.now() + 60_000).toISOString();
  const later = new Date(Date.now() + 120_000).toISOString();
  const judge = (input) => {
    const text = JSON.stringify(input);
    const request = { approval: digest(text), tools, claim, run };
    return decision(text, { ...request, mode: 'publish' });
  };
  const open = { ...value, latest_start: soon, until: later };
  assert.deepEqual(judge(open), open);
  assert.throws(() => judge(value));
});
test('receipt reconstruction rejects a different app even with a matching receipt digest', () => {
  assert.deepEqual(checkReceipt(bytes, value), receipt.sha256);
  assert.throws(() => checkReceipt(Buffer.concat([bytes, bytes]), value));
  const altered = Buffer.from(JSON.stringify({ ...receipt, source: tools }));
  assert.throws(() =>
    checkReceipt(altered, {
      ...value,
      licence: { ...licence, receipt_sha256: digest(altered) },
    })
  );
});
test('every signing and cleanup job must pass on the approved dispatch', () => {
  const actor = { login: 'vhpx' };
  const origin = {
    id: 123,
    path: '.github/workflows/desktop-stable-one-off.yaml',
    display_title: 'stable-one-off 1.1.2 10102 ' + signing_claim + ' ' + source,
    head_branch: 'main',
    head_repository: { full_name: 'tutur3u/platform' },
    head_sha: tools,
    event: 'workflow_dispatch',
    actor,
    triggering_actor: actor,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  };
  const names = [
    'Admit this run',
    'Find the approval',
    'Build without credentials (release)',
    'Build without credentials (successor)',
    'Confirm the approval before the signing',
    'Sign and notarize (release)',
    'Sign and notarize (successor)',
    'Confirm the approval before the checks',
    'From 1.0.0 to the next version',
    'From 1.0.3 to the next version',
    'From 1.1.0 to the next version',
    'From 1.1.1 to the next version',
    'From 1.1.1-idle to the next version',
    'From 1.1.1-quit to the next version',
    'From 1.1.1-reopen to the next version',
    'From 1.1.1-restart to the next version',
    'From 1.1.2 to the next version',
    'Idle update with clean',
    'Idle update with draft',
    'Idle update with answer',
    'Idle update with deleted',
    'Write the receipt',
    'Delete the private files',
  ];
  const jobs = names.map((name) => ({
    name,
    run_id: 123,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    head_sha: tools,
  }));
  const report = { jobs, total_count: jobs.length };
  checkBuild(origin, report, value);
  for (const changed of [
    { run_attempt: 2 },
    { head_sha: source },
    { id: 321 },
    { head_branch: 'other' },
  ])
    assert.throws(() => checkBuild({ ...origin, ...changed }, report, value));
  for (const patch of [
    { name: names[3] },
    { status: 'in_progress' },
    { run_attempt: 2 },
  ]) {
    const mixed = structuredClone(report);
    Object.assign(mixed.jobs[2], patch);
    assert.throws(() => checkBuild(origin, mixed, value));
  }
  jobs.at(-1).conclusion = 'skipped';
  assert.throws(() => checkBuild(origin, report, value));
  jobs.pop();
  report.total_count--;
  assert.throws(() => checkBuild(origin, report, value));
});
test('public reads fail on unavailable, short, long or different content', async () => {
  const file = { size: 6, sha256: hash };
  await checkPublic('sample', file, () => new Response('sample'));
  for (const body of ['sampl', 'sample!', 'sampLe'])
    await assert.rejects(checkPublic('sample', file, () => new Response(body)));
  await assert.rejects(
    checkSources(value, () => new Response(null, { status: 404 }))
  );
  await assert.rejects(
    checkSources({ ...value, licence: { ...licence, source_files: [] } }, () =>
      assert.fail()
    )
  );
});
test('the signed engine, notices and both packages are bound', () => {
  const plan = {
    latest: {
      version: '1.1.2',
      build: 10102,
      files: { image: { sha256: hash }, zip: { sha256: hash } },
    },
  };
  checkOpened(licence, plan, hash, licence.notice_text_sha256);
  for (const field of [
    'signed_engine_sha256',
    'notice_text_sha256',
    'dmg_sha256',
    'zip_sha256',
  ])
    assert.throws(() =>
      checkOpened(
        { ...licence, [field]: digest('other') },
        plan,
        hash,
        licence.notice_text_sha256
      )
    );
});
test('rollback requires its own decision and the exact saved record', async () => {
  const back = {
    mode: 'rollback',
    tools,
    claim,
    latest_start: new Date(now + 1000).toISOString(),
    until,
    worker,
    publication_run: run,
    journal_sha256: hash,
  };
  assert.deepEqual(read(back, { mode: 'rollback' }), back);
  assert.throws(() => read(back));
  await assert.rejects(
    restore(Buffer.from('changed'), back, '', () => assert.fail())
  );
});
test('the environment grants the opening key to one step and keeps the marker last', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/desktop-stable-publish.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.equal(workflow.match(/secrets\.STABLE_CHECK_AGE_KEY/gu).length, 1);
  assert.match(workflow, /environment: desktop-stable-check/u);
  assert.match(workflow, /github\.run_attempt == 1/u);
  assert.deepEqual(
    Array.from(workflow.matchAll(/run\.mjs (\w+)/gu), (m) => m[1]),
    [
      'admit',
      'restore',
      'verify',
      'open',
      'inspect',
      'snapshot',
      'files',
      'feed',
      'latest',
      'record',
      'complete',
    ]
  );
});

test('only a publication decision naming the same repeat can use checked_run', () => {
  const checked_run = '125';
  const repeat = { ...value, checked_run };
  assert.deepEqual(read(value, { checked_run: '' }), value);
  assert.deepEqual(read(repeat, { checked_run }), repeat);
  assert.throws(() => read(repeat));
  assert.throws(() => read(value, { checked_run }));
  assert.throws(() => read(repeat, { checked_run: '126' }));
  for (const id of [run, '0', 'abc'])
    assert.throws(() =>
      read({ ...value, checked_run: id }, { checked_run: id })
    );
});
