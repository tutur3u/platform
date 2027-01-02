import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { CHECKS, LIMITS, WITHDRAWN } from './contract.mjs';
import { APP_TREE } from './release-source.mjs';
import { assertApproval, decide, runUntil, titleOf } from './one-off.mjs';

import { assertCleanupTime } from './cleanup.mjs';
const source = 'b'.repeat(40);
const tools = 'a'.repeat(40);
const head = 'c'.repeat(40);
const NOW = Date.parse('2027-01-04T03:00:00Z');
const review = (reviewer) => ({
  reviewer,
  source_sha: source,
  tools_sha: tools,
  result: 'yes',
});
const right = {
  schema: 1,
  kind: 'one-off',
  app: 'com.tuturuuu.desktop',
  architecture: 'arm64',
  version: '1.1.2',
  build: '10102',
  successor: { version: '1.1.99', build: '10199' },
  source_sha: source,
  tools_sha: tools,
  app_tree: APP_TREE,
  claim_id: 'stable-110-a',
  sign: true,
  publish: false,
  reviews: [review('Reader one'), review('Reader two')],
  valid_from: '2027-01-04T02:00:00Z',
  until: { ...LIMITS },
};
const sum = (text) => createHash('sha256').update(text).digest('hex');
const envFor = (text) => ({
  RELEASE_CHANNEL: 'stable',
  RELEASE_EXPECTED_SHA: tools,
  RELEASE_SOURCE_SHA: source,
  RELEASE_VERSION: '1.1.2',
  RELEASE_BUILD: '10102',
  RELEASE_APPROVAL_ID: sum(text),
  RELEASE_CLAIM_ID: 'stable-110-a',
  RELEASE_ONE_OFF: text,
  GITHUB_RUN_ID: '42',
  GITHUB_SHA: head,
  JOB_RESULTS: JSON.stringify(
    Object.fromEntries(CHECKS.map((name) => [name, 'success']))
  ),
});
const run = {
  id: 42,
  path: '.github/workflows/desktop-stable-one-off.yaml',
  event: 'workflow_dispatch',
  head_branch: 'main',
  head_sha: head,
  run_attempt: 1,
  run_number: 2,
  actor: { login: 'vhpx' },
  triggering_actor: { login: 'vhpx' },
  display_title: `stable-one-off 1.1.2 10102 stable-110-a ${source}`,
  status: 'in_progress',
  conclusion: null,
};
const failed = {
  ...run,
  id: 41,
  run_number: 1,
  status: 'completed',
  conclusion: 'failure',
  display_title: `stable-one-off 1.1.2 10102 stable-110-0 ${source}`,
};

/** GitHub in memory. `change` edits its answers. */
function github({
  own = run,
  runs = [own, failed],
  repeats = [],
  count,
  rules,
  environment,
} = {}) {
  return async (path) => {
    if (path === 'actions/runs/42') return own;
    if (path.startsWith('actions/workflows/desktop-stable-one-off.yaml/runs?'))
      return { workflow_runs: runs, total_count: count ?? runs.length };
    if (path.startsWith('actions/workflows/desktop-stable-recheck.yaml/runs?'))
      return { workflow_runs: repeats, total_count: repeats.length };
    if (path.endsWith('/deployment-branch-policies'))
      return { branch_policies: rules ?? [{ name: 'main', type: 'branch' }] };
    return (
      environment ?? {
        name: path.split('/')[1],
        deployment_branch_policy: { custom_branch_policies: true },
      }
    );
  };
}
const ask = (
  mode,
  { text = JSON.stringify(right), env, now, limit, ...rest } = {}
) =>
  decide(
    mode,
    { ...envFor(text), ...env },
    {
      ...(limit && { limit }),
      read: github(rest),
      now: now ?? (() => NOW),
    }
  );

test('the exact request passes in every mode', async () => {
  for (const mode of ['admit', 'approve', 'finish']) await ask(mode);
  for (const limit of Object.keys(LIMITS)) await ask('recheck', { limit });
  await assert.rejects(ask('recheck'), /Unknown limit/u);
  await assert.rejects(ask('recheck', { limit: 'later' }), /Unknown limit/u);
  await ask('admit', {
    own: { ...run, run_number: 1 },
    runs: [{ ...run, run_number: 1 }],
  });
  assert.equal(
    titleOf({ version: '1.1.2', build: '10102', claim: 'x', source: 'y' }),
    'stable-one-off 1.1.2 10102 x y'
  );
  await assert.rejects(ask('publish'), /Unknown word/u);
});

test('an approval for anything else is refused', async () => {
  const others = [
    { version: '1.1.99' },
    { build: '10103' },
    { architecture: 'x64' },
    { app: 'com.tuturuuu.desktop.nightly' },
    { successor: { version: '1.1.2', build: '10102' } },
    { successor: undefined },
    { source_sha: head },
    { tools_sha: head },
    { claim_id: 'stable-110-b' },
    { sign: false },
    { publish: true },
    { kind: 'standing' },
    { extra: true },
    { reviews: undefined },
    { reviews: [review('Reader one')] },
    { reviews: [review('Reader one'), review('reader ONE')] },
    { reviews: [review('Reader one'), { ...review('Two'), result: 'no' }] },
    { reviews: [review('Reader one'), { ...review('Two'), source_sha: head }] },
    { reviews: [review('Reader one'), review('')] },
  ];
  for (const other of others)
    await assert.rejects(
      ask('approve', { text: JSON.stringify({ ...right, ...other }) }),
      undefined,
      JSON.stringify(other)
    );
});

test('only the exact text is approved', async () => {
  const text = JSON.stringify(right);
  for (const given of [`${text} `, `${text}\n`, '', undefined])
    await assert.rejects(
      ask('recheck', { limit: 'make', env: { RELEASE_ONE_OFF: given } }),
      /Another approval/u
    );
  const long = JSON.stringify(right, null, 2);
  await assert.rejects(ask('approve', { text: long }), /one line/u);
  // Without a variable, an empty text must not count as approved.
  await assert.rejects(ask('approve', { text: '' }));
});

test('each part of the run has a limit, and an approval only shortens it', () => {
  const at = (now, limit, change = {}) => {
    const text = JSON.stringify({ ...right, ...change });
    const request = {
      approval: sum(text),
      source,
      tools,
      claim: 'stable-110-a',
    };
    return () => assertApproval(text, request, limit, Date.parse(now));
  };
  assert.throws(at('2027-01-04T01:59:59Z', 'make'), /not hold yet/u);
  const deadlines = {
    make: '2027-01-04T18:00:00+07:00',
    try: '2027-01-04T20:00:00+07:00',
    close: '2027-01-04T21:00:00+07:00',
  };
  for (const [limit, last] of Object.entries(deadlines)) {
    const after = new Date(Date.parse(last) + 1000).toISOString();
    const before = new Date(Date.parse(last) - 1000).toISOString();
    assert.equal(at(before, limit)(), Date.parse(last));
    assert.throws(at(last, limit), /has ended/u);
    assert.throws(at(after, limit), /has ended/u);
    const later = Object.fromEntries(
      Object.keys(LIMITS).map((name) => [name, '2027-01-04T16:59:00Z'])
    );
    assert.throws(at(last, limit, { until: later }), /has ended/u);
  }
  // Signing is over, and the sealed files may still be tried.
  assert.throws(at('2027-01-04T11:15:00Z', 'make'), /has ended/u);
  assert.doesNotThrow(at('2027-01-04T11:15:00Z', 'try'));
  const early = { ...LIMITS, make: '2027-01-04T03:00:00Z' };
  assert.throws(at(early.make, 'make', { until: early }), /has ended/u);
  assert.doesNotThrow(at(early.make, 'try', { until: early }));
  for (const until of [
    undefined,
    {},
    { ...LIMITS, more: LIMITS.close },
    { ...LIMITS, try: undefined },
    { ...LIMITS, make: '2027-01-04' },
    { ...LIMITS, close: '2026-13-30T14:00:00Z' },
    { ...LIMITS, make: LIMITS.close },
  ])
    assert.throws(at('2027-01-04T03:00:00Z', 'make', { until }));
});

test('a slow answer of GitHub does not stretch the time', async () => {
  for (const limit of Object.keys(LIMITS)) {
    const times = [NOW, NOW];
    const now = () => times.shift() ?? Date.parse(LIMITS[limit]);
    await assert.rejects(ask('recheck', { limit, now }), /is over/u);
  }
  const now = () => Date.parse(LIMITS.make);
  await assert.rejects(ask('admit', { now }), /is over/u);
});

test('an approval that was taken away stops the next look at it', async () => {
  const text = JSON.stringify(right);
  const RELEASE_APPROVAL_ID = sum(text);
  for (const [mode, limit] of [
    ['recheck', 'make'],
    ['recheck', 'try'],
    ['finish', undefined],
  ])
    for (const RELEASE_ONE_OFF of ['', '{}'])
      await assert.rejects(
        ask(mode, { limit, env: { RELEASE_APPROVAL_ID, RELEASE_ONE_OFF } }),
        /Another approval/u
      );
});

test('the receipt needs every earlier job', async () => {
  for (const name of CHECKS)
    for (const result of ['failure', 'skipped', 'cancelled', undefined]) {
      const all = Object.fromEntries(CHECKS.map((one) => [one, 'success']));
      const JOB_RESULTS = JSON.stringify({ ...all, [name]: result });
      await assert.rejects(
        ask('finish', { env: { JOB_RESULTS } }),
        new RegExp(`${name} did not pass`, 'u')
      );
    }
});

test('a program ends at the limit with all that it started', async (t) => {
  const node = (code) => [process.execPath, '-e', code];
  const env = { PATH: process.env.PATH };
  const soon = () => Date.now() + 20_000;
  await runUntil(soon(), node(''), env);
  await assert.rejects(
    runUntil(soon(), node('process.exit(3)'), env),
    /failed/u
  );
  await assert.rejects(runUntil(Date.now() - 1, node(''), env), /is over/u);
  await assert.rejects(runUntil(soon(), [], env), /nothing to run/u);

  const folder = mkdtempSync(join(tmpdir(), 'stable-limit-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'pid');
  const child = 'setInterval(() => {}, 1000)';
  const parent = `const { spawn } = require('node:child_process');
const { pid } = spawn(process.execPath, ['-e', ${JSON.stringify(child)}]);
require('node:fs').writeFileSync(${JSON.stringify(file)}, String(pid));
${child}`;
  await assert.rejects(
    runUntil(Date.now() + 3000, node(parent), env),
    /is over/u
  );
  const pid = Number(readFileSync(file, 'utf8'));
  const isGone = () => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  };
  for (let tries = 0; !isGone() && tries < 50; tries += 1) await sleep(100);
  assert.ok(isGone());
});

test('another run, account, branch or attempt may not release', async () => {
  for (const other of [
    { id: 43 },
    { path: '.github/workflows/desktop-stable-release.yaml' },
    { event: 'push' },
    { head_branch: 'feature' },
    { head_sha: source },
    { run_attempt: 2 },
    { actor: { login: 'somebody' } },
    { triggering_actor: { login: 'somebody' } },
    { display_title: 'stable-one-off' },
  ])
    await assert.rejects(
      ask('admit', { own: { ...run, ...other } }),
      /may not release/u,
      JSON.stringify(other)
    );
});

test('a claim is used once, and a finished release ends all of it', async () => {
  const claimed = { ...failed, display_title: run.display_title };
  for (const [other, words] of [
    [claimed, /had this claim/u],
    [{ ...failed, conclusion: 'success' }, /made already/u],
    [{ ...failed, status: 'queued', conclusion: null }, /not finished/u],
  ])
    await assert.rejects(ask('admit', { runs: [run, other] }), words);
  await assert.rejects(ask('admit', { count: 3 }), /incomplete/u);
  // Whoever deletes a run could use its claim again.
  await assert.rejects(ask('admit', { runs: [run] }), /is missing/u);
  await assert.rejects(ask('admit', { runs: [failed] }), /not in the list/u);
  await assert.rejects(ask('admit', { runs: [] }), /not in the list/u);
  const third = { ...failed, id: 40, run_number: 3 };
  await assert.rejects(ask('admit', { runs: [run, third] }), /is missing/u);
  await assert.rejects(
    ask('admit', { own: run, runs: [{ ...run, run_number: 1 }] }),
    /two numbers/u
  );
});

test('both environments have to be limited to main', async () => {
  for (const rules of [
    [],
    [{ name: '*', type: 'branch' }],
    [{ name: 'main', type: 'tag' }],
    [
      { name: 'main', type: 'branch' },
      { name: 'dev', type: 'branch' },
    ],
  ])
    await assert.rejects(ask('admit', { rules }), /limited to main/u);
  await assert.rejects(
    ask('admit', {
      environment: {
        name: 'desktop-stable-approval',
        deployment_branch_policy: null,
      },
    }),
    /limited to main/u
  );
});

test('cleanup must finish before 21:00 in Vietnam', () => {
  const env = envFor(JSON.stringify(right));
  const cutoff = Date.parse('2027-01-04T21:00:00+07:00');
  assertCleanupTime(env, cutoff - 1000);
  for (const time of [cutoff, cutoff + 1000])
    assert.throws(() => assertCleanupTime(env, time), /approval has ended/u);
});

test('deletion after a shortened approval is late even if the receipt was on time', () => {
  const env = envFor(
    JSON.stringify({
      ...right,
      until: { ...LIMITS, close: '2027-01-04T13:30:00Z' },
    })
  );
  assertCleanupTime(env, Date.parse('2027-01-04T13:29:59Z'));
  assert.throws(
    () => assertCleanupTime(env, Date.parse('2027-01-04T13:30:01Z')),
    /approval has ended/u
  );
  assert.throws(() =>
    assertCleanupTime({ ...env, RELEASE_ONE_OFF: undefined }, NOW)
  );
});

test('a running or successful repeat blocks a second signing', async () => {
  for (const repeat of [run, { ...failed, conclusion: 'success' }])
    await assert.rejects(ask('admit', { repeats: [repeat] }));
  await ask('admit', { repeats: [failed] });
});

test('after the one withdrawn repeat, a version can be made once more and no more', async () => {
  const green = { ...failed, conclusion: 'success' };
  const withdrawn = { ...green, id: Number(WITHDRAWN.repetition) };
  await ask('admit', { repeats: [withdrawn, failed] });
  // Every other number counts.
  for (const id of [withdrawn.id + 1, Number(WITHDRAWN.signing), undefined])
    await assert.rejects(
      ask('admit', { repeats: [{ ...green, id }] }),
      /made already/u
    );
  // It is there now, by its signing run or by a repeat of its checks.
  for (const second of [
    { repeats: [withdrawn], runs: [run, green] },
    { repeats: [withdrawn, green] },
  ])
    await assert.rejects(ask('admit', second), /made already/u);
  // It has to have ended like any other.
  const open = { ...withdrawn, status: 'queued', conclusion: null };
  await assert.rejects(ask('admit', { repeats: [open] }), /not finished/u);
});

/** The runs that made 1.1.0: five red signings, then one green repeat. */
const signings110 = [1, 2, 3, 4, 5].map((number) => ({
  ...failed,
  id: number,
  run_number: number,
  display_title: `stable-one-off 1.1.0 10100 stable-110-run-${number} ${source}`,
}));
const repeats110 = [1, 2, 3, 4].map((number) => ({
  ...failed,
  id: 10 + number,
  run_number: number,
  conclusion: number === 4 ? 'success' : 'failure',
  display_title: `stable-recheck 1.1.0 10100 stable-110-repeat-${number} ${tools} ${sum('')} 5`,
}));

test('a green run of an older version does not block this one', async () => {
  const own = { ...run, run_number: 6 };
  const history = {
    own,
    runs: [own, ...signings110],
    repeats: repeats110,
  };
  for (const mode of ['admit', 'approve', 'finish']) await ask(mode, history);
  const [first, ...others] = signings110;
  const green = { ...first, conclusion: 'success' };
  await ask('admit', { ...history, runs: [own, green, ...others] });
  // The rules on open runs and on used claims hold for every version.
  for (const [change, words] of [
    [{ status: 'queued', conclusion: null }, /not finished/u],
    [
      { display_title: `stable-one-off 1.1.0 10100 stable-110-a ${source}` },
      /had this claim/u,
    ],
  ])
    await assert.rejects(
      ask('admit', {
        ...history,
        runs: [own, { ...first, ...change }, ...others],
      }),
      words
    );
  await assert.rejects(
    ask('admit', { ...history, runs: [own, ...others] }),
    /is missing/u
  );
});

test('a green run of this version or without a clear title blocks it', async () => {
  const own = { ...run, run_number: 6 };
  const titles = [
    `stable-one-off 1.1.2 10102 stable-112-b ${source}`,
    `stable-recheck 1.1.2 10102 stable-112-b ${tools} ${sum('')} 5`,
    'stable-one-off 1.1.0',
    'stable-one-off 1.1.0.1 10100 claim',
    'Desktop Stable 1.1.0 10100 claim',
    '',
    null,
    undefined,
  ];
  for (const display_title of titles) {
    const green = { conclusion: 'success', display_title };
    const [first, ...others] = signings110;
    await assert.rejects(
      ask('admit', { own, runs: [own, { ...first, ...green }, ...others] }),
      /made already/u,
      String(display_title)
    );
    const repeats = [...repeats110, { ...repeats110[0], ...green }];
    await assert.rejects(
      ask('admit', { own, runs: [own, ...signings110], repeats }),
      /made already/u,
      String(display_title)
    );
  }
});
