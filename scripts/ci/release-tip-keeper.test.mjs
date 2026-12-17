import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertRead,
  COALESCED_GATES,
  COOLDOWN_MINUTES,
  decide,
  ignoreReason,
  main,
  RERUN_GATES,
  rerunCommand,
} from './release-tip-keeper.mjs';

const repository = { full_name: 'tutur3u/platform' };
const [TIP, CAND, OLD] = ['c', 'b', 'a'].map((c) => c.repeat(40));
let nextId = 500;

const run = (workflow, sha, overrides = {}) => ({
  id: (nextId += 1),
  run_number: 10,
  run_attempt: 1,
  path: `.github/workflows/${workflow}`,
  event: 'push',
  head_branch: 'main',
  head_sha: sha,
  repository,
  head_repository: repository,
  status: 'completed',
  conclusion: 'cancelled',
  run_started_at: '2026-12-16T00:00:00Z',
  ...overrides,
});

/**
 * GitHub reads: `runs` lists every gate run; the fixture answers status and
 * head_sha queries from it. `compare[sha]` is the main...sha status.
 */
function github(runs, compare = {}) {
  const reads = [];
  const gh = ([, path]) => {
    reads.push(path);
    const list = /\/workflows\/([^/]+)\/runs\?(.*)$/u.exec(path);
    if (list) {
      const query = new URLSearchParams(list[2]);
      assert.equal(query.get('branch'), 'main');
      assert.equal(query.get('event'), 'push');
      return {
        workflow_runs: runs.filter(
          (item) =>
            item.path === `.github/workflows/${list[1]}` &&
            (!query.get('status') || item.status === query.get('status')) &&
            (!query.get('head_sha') || item.head_sha === query.get('head_sha'))
        ),
      };
    }
    const cmp = /\/compare\/refs\/heads\/main\.\.\.([0-9a-f]{40})$/u.exec(path);
    if (cmp) return { status: compare[cmp[1]] ?? 'behind' };
    throw new Error(`Unexpected read: ${path}`);
  };
  gh.reads = reads;
  return gh;
}

const rerunIds = (decision) => decision.reruns.map(({ runId }) => runId);

test('a cancelled coalesced gate with nothing in flight makes its SHA the candidate', () => {
  const trigger = run('turbo-unit-tests.yaml', CAND);
  const oxc = run('oxc-check.yaml', CAND);
  const fast = run('main-fast-checks.yaml', CAND, { conclusion: 'success' });
  const type = run('type-check.yaml', CAND, {
    status: 'in_progress',
    conclusion: null,
  });
  const security = run('security-checks.yaml', CAND, { conclusion: 'success' });
  const decision = decide(
    trigger,
    github([trigger, oxc, fast, type, security])
  );
  assert.equal(decision.action, 'rerun');
  assert.equal(decision.candidate, CAND);
  assert.equal(decision.reason, 'new candidate');
  // Passed and running gates keep their runs; only the cancelled ones rerun.
  assert.deepEqual(rerunIds(decision), [trigger.id, oxc.id]);
});

test('an operator rerun in flight is the candidate', () => {
  // The manual cancel-then-rerun at a SHA puts attempt 2 in flight.
  const manual = run('turbo-unit-tests.yaml', CAND, {
    run_attempt: 2,
    status: 'in_progress',
    conclusion: null,
  });
  const otherSha = run('oxc-check.yaml', TIP);
  const decision = decide(otherSha, github([manual, otherSha]));
  assert.equal(decision.action, 'skip');
  assert.equal(decision.candidate, CAND);
  assert.equal(decision.reruns.length, 0);

  const sameSha = run('oxc-check.yaml', CAND);
  const joined = decide(sameSha, github([manual, sameSha]));
  assert.equal(joined.action, 'rerun');
  assert.equal(joined.reason, 'candidate in flight');
  assert.deepEqual(rerunIds(joined), [sameSha.id]);
});

test('a gate that passed on any attempt is never rerun', () => {
  const trigger = run('oxc-check.yaml', CAND);
  const passedOnRetry = run('turbo-unit-tests.yaml', CAND, {
    run_attempt: 2,
    conclusion: 'success',
  });
  const cancelledEarlier = run('turbo-unit-tests.yaml', CAND, {
    run_number: 9,
  });
  const decision = decide(
    trigger,
    github([trigger, passedOnRetry, cancelledEarlier])
  );
  assert.deepEqual(rerunIds(decision), [trigger.id]);

  // A newer cancelled first attempt at the same SHA does not hide an older
  // pass: the gate already has its verdict.
  const passedEarlier = run('main-fast-checks.yaml', CAND, {
    run_number: 8,
    conclusion: 'success',
  });
  const cancelledLater = run('main-fast-checks.yaml', CAND, {
    run_number: 11,
  });
  const later = decide(
    trigger,
    github([trigger, passedEarlier, cancelledLater])
  );
  assert.deepEqual(rerunIds(later), [trigger.id]);
});

test('a failed or rerun gate keeps its verdict', () => {
  const trigger = run('oxc-check.yaml', CAND);
  const failed = run('main-fast-checks.yaml', CAND, { conclusion: 'failure' });
  const timedOut = run('type-check.yaml', CAND, { conclusion: 'timed_out' });
  const retriedCancelled = run('turbo-unit-tests.yaml', CAND, {
    run_attempt: 2,
  });
  const decision = decide(
    trigger,
    github([trigger, failed, timedOut, retriedCancelled])
  );
  assert.deepEqual(rerunIds(decision), [trigger.id]);
});

test('a SHA that is not on main is never a candidate', () => {
  for (const status of ['ahead', 'diverged', undefined]) {
    const trigger = run('oxc-check.yaml', CAND);
    const decision = decide(
      trigger,
      github([trigger], { [CAND]: status ?? 'x' })
    );
    assert.equal(decision.action, 'skip', String(status));
    assert.equal(decision.reason, 'not on main');
    assert.equal(decision.reruns.length, 0);
  }
  for (const status of ['identical', 'behind']) {
    const trigger = run('oxc-check.yaml', CAND);
    assert.equal(
      decide(trigger, github([trigger], { [CAND]: status })).action,
      'rerun'
    );
  }
});

test('its own reruns and other completions never wake it', () => {
  const cases = [
    [
      'attempt 2 cancelled',
      run('turbo-unit-tests.yaml', CAND, { run_attempt: 2 }),
    ],
    ['attempt 3 cancelled', run('oxc-check.yaml', CAND, { run_attempt: 3 })],
    ['success', run('oxc-check.yaml', CAND, { conclusion: 'success' })],
    ['failure', run('oxc-check.yaml', CAND, { conclusion: 'failure' })],
    ['type check', run('type-check.yaml', CAND)],
    ['security', run('security-checks.yaml', CAND)],
    ['codeql', run('codeql.yml', CAND)],
    ['pull request', run('oxc-check.yaml', CAND, { event: 'pull_request' })],
    ['dispatch', run('oxc-check.yaml', CAND, { event: 'workflow_dispatch' })],
    ['production', run('oxc-check.yaml', CAND, { head_branch: 'production' })],
    [
      'fork',
      run('oxc-check.yaml', CAND, {
        head_repository: { full_name: 'x/platform' },
      }),
    ],
    ['short SHA', run('oxc-check.yaml', 'abc123')],
  ];
  for (const [label, trigger] of cases) {
    assert.ok(ignoreReason(trigger), label);
    const gh = github([trigger]);
    const decision = decide(trigger, gh);
    assert.equal(decision.action, 'ignore', label);
    assert.equal(gh.reads.length, 0, label);
  }
});

test('a second trigger for a candidate already rerun does nothing more', () => {
  const trigger = run('oxc-check.yaml', CAND);
  const test = run('turbo-unit-tests.yaml', CAND);
  const first = decide(trigger, github([trigger, test]));
  assert.deepEqual(rerunIds(first), [test.id, trigger.id]);
  // GitHub now lists both as attempt 2 in flight.
  const rerun = (item) => ({
    ...item,
    run_attempt: 2,
    status: 'queued',
    conclusion: null,
  });
  const second = decide(trigger, github([rerun(trigger), rerun(test)]));
  assert.equal(second.action, 'skip');
  assert.equal(second.reruns.length, 0);
});

test('CodeQL is never rerun and only release gates are considered', () => {
  assert.ok(!RERUN_GATES.some((gate) => /codeql/iu.test(gate)));
  assert.deepEqual([...COALESCED_GATES].sort(), [
    'main-fast-checks.yaml',
    'oxc-check.yaml',
    'turbo-unit-tests.yaml',
  ]);
  const trigger = run('oxc-check.yaml', CAND);
  const codeql = run('codeql.yml', CAND);
  const decision = decide(trigger, github([trigger, codeql]));
  assert.deepEqual(rerunIds(decision), [trigger.id]);
});

// main() talks to GitHub only through `exec`; the fake answers reads from
// the fixture and records every command.
function cli(gh, { failRerun } = {}) {
  const commands = [];
  const exec = (cmd, args, options) => {
    commands.push([cmd, ...args]);
    assert.ok(options.timeout > 0 && options.timeout <= 10_000, 'timeout');
    assert.equal(cmd, 'gh');
    if (args[0] === 'api') return JSON.stringify(gh(args));
    if (failRerun?.(args)) throw new Error('HTTP 403 rerun refused');
    return '';
  };
  return { commands, exec };
}

function eventFile(t, trigger) {
  const dir = mkdtempSync(join(tmpdir(), 'release-tip-keeper-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const eventPath = join(dir, 'event.json');
  writeFileSync(eventPath, JSON.stringify({ workflow_run: trigger }));
  return eventPath;
}

const parseLine = (line) => {
  assert.equal(line.slice(0, 19), 'release-tip-keeper ');
  return JSON.parse(line.slice(19));
};

test('each decision logs one line with the candidate and reruns', (t) => {
  const trigger = run('oxc-check.yaml', CAND);
  const { commands, exec } = cli(github([trigger]));
  const lines = [];
  main({
    eventPath: eventFile(t, trigger),
    exec,
    log: (line) => lines.push(line),
  });
  assert.equal(lines.length, 1);
  assert.deepEqual(parseLine(lines[0]), {
    action: 'rerun',
    trigger: trigger.id,
    sha: CAND,
    candidate: CAND,
    rerun: [`oxc-check.yaml#${trigger.id}`],
    reason: 'new candidate',
  });
  // Reads are plain GETs; the one write is a whole-run rerun of this run.
  const writes = commands.filter(([, verb]) => verb !== 'api');
  assert.deepEqual(writes, [
    ['gh', 'run', 'rerun', String(trigger.id), '--repo', 'tutur3u/platform'],
  ]);
  for (const command of commands.filter(([, verb]) => verb === 'api'))
    assert.equal(command.length, 3, JSON.stringify(command));
});

test('a decision fits the job timeout', () => {
  // Five gate listings, one compare and five per-SHA reads, then at most
  // five reruns: 16 calls of at most 10 s stay inside the 5-minute job.
  const trigger = run('oxc-check.yaml', CAND);
  const others = RERUN_GATES.filter((gate) => gate !== 'oxc-check.yaml').map(
    (gate) => run(gate, CAND)
  );
  const gh = github([trigger, ...others]);
  const decision = decide(trigger, gh);
  assert.equal(decision.reruns.length, RERUN_GATES.length);
  assert.equal(gh.reads.length, 2 * RERUN_GATES.length + 1);
  assert.ok((gh.reads.length + decision.reruns.length) * 10 < 5 * 60);
});

test('a rerun that fails still logs the decision, then fails the job', (t) => {
  const trigger = run('oxc-check.yaml', CAND);
  const test = run('turbo-unit-tests.yaml', CAND);
  const { commands, exec } = cli(github([trigger, test]), {
    failRerun: (args) => args[2] === String(trigger.id),
  });
  const lines = [];
  assert.throws(
    () =>
      main({
        eventPath: eventFile(t, trigger),
        exec,
        log: (line) => lines.push(line),
      }),
    /403/u
  );
  assert.equal(lines.length, 1);
  const logged = parseLine(lines[0]);
  assert.equal(logged.action, 'rerun');
  assert.deepEqual(logged.rerun, [`turbo-unit-tests.yaml#${test.id}`]);
  assert.match(logged.error, /403/u);
  assert.equal(commands.filter(([, verb]) => verb === 'run').length, 2);
});

test('GitHub access is limited to GET reads and whole-run reruns', () => {
  assertRead(['api', 'repos/tutur3u/platform/compare/refs/heads/main...x']);
  for (const args of [
    ['api', '-X', 'POST', 'repos/x'],
    ['api', '--method', 'POST', 'repos/x'],
    ['api', 'repos/x', '-f', 'a=b'],
    ['api', 'repos/x', '--input', 'body.json'],
    ['api', '-XPOST'],
    ['workflow', 'run', 'web-production.yaml'],
    ['run', 'cancel', '1'],
    ['api'],
  ])
    assert.throws(() => assertRead(args), /plain GETs/u, JSON.stringify(args));
  assert.deepEqual(rerunCommand(42), [
    'run',
    'rerun',
    '42',
    '--repo',
    'tutur3u/platform',
  ]);
  for (const id of ['0', '-1', '1 --failed', '1;x', ''])
    assert.throws(() => rerunCommand(id), /Invalid run id/u, id);
});

test('a cancellation elsewhere finishes the one candidate in flight', () => {
  const manual = run('turbo-unit-tests.yaml', CAND, {
    run_attempt: 2,
    status: 'in_progress',
    conclusion: null,
  });
  const leftOver = run('oxc-check.yaml', CAND);
  const elsewhere = run('main-fast-checks.yaml', TIP);
  const decision = decide(elsewhere, github([manual, leftOver, elsewhere]));
  assert.equal(decision.action, 'rerun');
  assert.equal(decision.candidate, CAND);
  assert.equal(decision.reason, 'finish the candidate in flight');
  // Only the candidate's cancelled gate, never the triggering SHA's.
  assert.deepEqual(rerunIds(decision), [leftOver.id]);

  const off = decide(
    elsewhere,
    github([manual, leftOver, elsewhere], { [CAND]: 'diverged' })
  );
  assert.equal(off.action, 'skip');
  assert.equal(off.reason, 'the candidate in flight is not on main');
  assert.deepEqual(off.reruns, []);
});

test('several candidates in flight start nothing more', () => {
  const inFlight = [CAND, OLD].map((sha) =>
    run('turbo-unit-tests.yaml', sha, {
      run_attempt: 2,
      status: 'queued',
      conclusion: null,
    })
  );
  const leftOver = run('oxc-check.yaml', CAND);
  const elsewhere = run('main-fast-checks.yaml', TIP);
  const decision = decide(
    elsewhere,
    github([...inFlight, leftOver, elsewhere])
  );
  assert.equal(decision.action, 'skip');
  assert.equal(decision.reason, 'several candidates are in flight');
  assert.deepEqual(decision.candidate, [OLD, CAND].sort());
  assert.deepEqual(decision.reruns, []);

  // A cancellation at one of them does not drive it past the other.
  const atCandidate = decide(leftOver, github([...inFlight, leftOver]));
  assert.equal(atCandidate.action, 'skip');
  assert.equal(atCandidate.reason, 'several candidates are in flight');
  assert.deepEqual(atCandidate.reruns, []);
});

test('a new candidate waits out the cooldown after a rerun starts', () => {
  const now = Date.parse('2026-12-17T01:00:00Z');
  const startedAgo = (minutes) =>
    new Date(now - minutes * 60_000).toISOString();
  const finished = (minutes) =>
    run('oxc-check.yaml', OLD, {
      run_attempt: 2,
      conclusion: 'success',
      run_started_at: startedAgo(minutes),
    });
  const trigger = run('main-fast-checks.yaml', TIP);
  for (const started of [
    finished(COOLDOWN_MINUTES - 1),
    finished(0),
    finished(-5),
    run('oxc-check.yaml', OLD, {
      run_attempt: 2,
      conclusion: 'success',
      run_started_at: undefined,
    }),
  ]) {
    const decision = decide(trigger, github([started, trigger]), now);
    assert.equal(decision.action, 'skip', started.run_started_at);
    assert.equal(decision.reason, 'a rerun started within the cooldown');
    assert.deepEqual(decision.reruns, []);
  }
  const after = decide(
    trigger,
    github([finished(COOLDOWN_MINUTES + 1), trigger]),
    now
  );
  assert.equal(after.action, 'rerun');
  assert.deepEqual(rerunIds(after), [trigger.id]);

  // The cooldown never stops the candidate in flight from finishing.
  const inFlight = run('turbo-unit-tests.yaml', CAND, {
    run_attempt: 2,
    status: 'in_progress',
    conclusion: null,
    run_started_at: startedAgo(1),
  });
  const leftOver = run('oxc-check.yaml', CAND);
  const finishing = decide(trigger, github([inFlight, leftOver, trigger]), now);
  assert.equal(finishing.reason, 'finish the candidate in flight');
  assert.deepEqual(rerunIds(finishing), [leftOver.id]);

  // Nor a cancellation at the candidate itself from joining it.
  const joining = decide(leftOver, github([inFlight, leftOver]), now);
  assert.equal(joining.reason, 'candidate in flight');
  assert.deepEqual(rerunIds(joining), [leftOver.id]);
});

test('every unfinished status holds a candidate', () => {
  for (const status of [
    'requested',
    'waiting',
    'pending',
    'queued',
    'in_progress',
  ]) {
    const held = run('turbo-unit-tests.yaml', CAND, {
      run_attempt: 2,
      status,
      conclusion: null,
    });
    const elsewhere = run('oxc-check.yaml', TIP);
    const decision = decide(elsewhere, github([held, elsewhere]));
    assert.equal(decision.candidate, CAND, status);
    assert.deepEqual(decision.reruns, [], status);
  }
});

test("an operator's manual attempt 2 at e3f08a4154 is the candidate", () => {
  // The operator cancelled and reran Test at e3f08a4154; a later push's
  // cancelled gates must not start a second candidate, and that SHA's own
  // cancelled gates join it.
  const manualSha = 'e3f08a41547d7a6218eeb42624a7ed9d4b76c821';
  const manual = run('turbo-unit-tests.yaml', manualSha, {
    run_attempt: 2,
    status: 'queued',
    conclusion: null,
  });
  const newerPush = run('main-fast-checks.yaml', TIP);
  const skipped = decide(newerPush, github([manual, newerPush]));
  assert.equal(skipped.action, 'skip');
  assert.equal(skipped.reason, 'another candidate is in flight');
  assert.equal(skipped.candidate, manualSha);
  assert.equal(skipped.reruns.length, 0);

  const oxc = run('oxc-check.yaml', manualSha);
  const joined = decide(oxc, github([manual, oxc]));
  assert.equal(joined.action, 'rerun');
  assert.equal(joined.candidate, manualSha);
  assert.deepEqual(rerunIds(joined), [oxc.id]);
});

test('a cancelled rerun is never rerun again', () => {
  // Attempt 2 of every gate at the candidate was cancelled. Its completion
  // is ignored, and a fresh attempt-1 cancellation at the same SHA finds
  // nothing to rerun, so the keeper cannot loop on a SHA.
  const retries = RERUN_GATES.map((gate) =>
    run(gate, CAND, { run_attempt: 2 })
  );
  for (const retry of retries) {
    const gh = github(retries);
    assert.equal(decide(retry, gh).action, 'ignore', retry.path);
    assert.equal(gh.reads.length, 0, retry.path);
  }
  const trigger = run('oxc-check.yaml', CAND, { run_number: 9 });
  const decision = decide(trigger, github([...retries, trigger]));
  assert.equal(decision.action, 'skip');
  assert.equal(decision.reason, 'nothing to rerun');
  assert.deepEqual(decision.reruns, []);
});
