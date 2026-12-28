// The trusted CodeQL new-alert gate. codeql.yml reads this script from the
// pull request's base commit (HEAD^1 of the merge ref), so it must be on main
// before the CodeQL workflow can tell new findings from pre-existing ones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  receipt,
  findings,
  highSeverity,
  main,
  newHighFindings,
} = require('./codeql-new-alerts.js');
const severityCases = require('./fixtures/codeql-severity-cases.js');

const rules = [
  { id: 'py/high', properties: { 'security-severity': '8.1' } },
  { id: 'py/critical', properties: { 'security-severity': '9.8' } },
  { id: 'py/medium', properties: { 'security-severity': '5.0' } },
];
const result = (ruleId, hash, uri = 'pkg/a.py') => ({
  locations: [
    {
      physicalLocation: {
        artifactLocation: { uri },
        region: { startLine: 3 },
      },
    },
  ],
  message: { text: `exploit detail ${hash}` },
  partialFingerprints: { primaryLocationLineHash: hash },
  ruleId,
});
const sarif = (results) => ({
  runs: [{ results, tool: { driver: { rules } } }],
});

test('only high/critical results absent from the baseline are new', () => {
  const base = sarif([result('py/high', 'h1'), result('py/medium', 'h2')]);
  const head = sarif([
    result('py/high', 'h1'),
    result('py/medium', 'h9'),
    result('py/critical', 'h3', 'pkg/new.py'),
    result('py/high', 'h4'),
  ]);
  assert.deepEqual(
    newHighFindings(head, base).map(({ ruleId, uri }) => `${ruleId}@${uri}`),
    ['py/critical@pkg/new.py', 'py/high@pkg/a.py']
  );
  assert.deepEqual(newHighFindings(base, base), []);
  // Without a baseline every high/critical result counts as new.
  assert.equal(newHighFindings(head, { runs: [] }).length, 3);
});

test('rules with unreadable severities count as high', () => {
  const shared = JSON.parse(fs.readFileSync(severityCases.fixture, 'utf8'));
  const actual = Object.fromEntries(
    findings(shared).map(({ ruleId, severity }) => [
      ruleId,
      severity >= highSeverity,
    ])
  );
  assert.deepEqual(actual, severityCases.blocking);
});

function harness(
  t,
  { analyses, baseline, baselines, head, headSha, runs, jobs }
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeql-new-alerts-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  fs.writeFileSync(
    path.join(dir, 'python.sarif'),
    JSON.stringify(
      head ?? sarif([result('py/high', 'h1'), result('py/critical', 'h3')])
    )
  );
  const keys = [
    'BASELINE_REF',
    'GITHUB_REPOSITORY',
    'GITHUB_TOKEN',
    'GITHUB_SHA',
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    process.exitCode = undefined;
  });
  Object.assign(process.env, {
    BASELINE_REF: 'refs/heads/main',
    GITHUB_REPOSITORY: 'example/platform',
    GITHUB_TOKEN: 'synthetic',
  });
  if (headSha) process.env.GITHUB_SHA = headSha;
  else delete process.env.GITHUB_SHA;
  const requests = [];
  t.mock.method(global, 'fetch', async (url) => {
    requests.push(String(url));
    if (jobs && String(url).includes('/attempts/1/jobs?'))
      return {
        ok: true,
        json: async () => ({ jobs, total_count: jobs.length }),
      };
    const parsed = new URL(url);
    if (String(url).includes('/actions/workflows/')) {
      const sha = parsed.searchParams.get('head_sha');
      const workflow = parsed.pathname.split('/').at(-2);
      return {
        json: async () => ({
          workflow_runs: runs?.[`${workflow}|${sha}`] ??
            runs?.[sha] ?? [
              {
                conclusion: 'success',
                event: 'push',
                head_branch: 'main',
                head_sha: sha,
              },
            ],
        }),
        ok: true,
        status: 200,
      };
    }
    const page = Number(parsed.searchParams.get('page') ?? 1);
    return {
      json: async () =>
        String(url).includes('/analyses?')
          ? (analyses[page - 1] ?? []).map((analysis) => ({
              commit_sha: 'a'.repeat(40),
              ...analysis,
            }))
          : (baselines?.[parsed.pathname.split('/').at(-1)] ?? baseline),
      ok: true,
      status: 200,
    };
  });
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(String(line)));
  t.mock.method(console, 'error', (line) => lines.push(String(line)));
  return {
    dir,
    output: () => lines.join('\n'),
    requests,
  };
}

const filler = (count) =>
  Array.from({ length: count }, (_, index) => ({
    category: '/language:javascript-typescript',
    id: 1000 + index,
  }));

test('a baseline buried behind other categories is still found', async (t) => {
  // Frequent categories (one per main push) list first; page until found.
  const run = harness(t, {
    analyses: [
      filler(100),
      [...filler(20), { category: '/language:python', id: 7 }],
    ],
    baseline: sarif([result('py/high', 'h1'), result('py/critical', 'h3')]),
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, undefined, run.output());
  assert.ok(run.requests.some((url) => url.endsWith('/analyses/7')));
});

test('a missing baseline fails closed and identifies every blocking result', async (t) => {
  const run = harness(t, { analyses: [filler(30)], baseline: { runs: [] } });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, 1);
  const output = run.output();
  assert.match(
    output,
    /2 new high\/critical CodeQL result\(s\) \(1 critical, 1 high\)/u
  );
  assert.match(output, /::error::CodeQL high result: py\/high at pkg\/a.py:3/u);
  assert.match(
    output,
    /::error::CodeQL critical result: py\/critical at pkg\/a.py:3/u
  );
  assert.doesNotMatch(output, /exploit detail/u);
});

test('diagnostics identify only new results and escape workflow commands', async (t) => {
  const unsafe = result(
    'py/high\r\n::notice::forged%0A',
    'new',
    'pkg/%file\n::warning::forged.py'
  );
  const run = harness(t, {
    analyses: [[{ category: '/language:python', id: 7 }]],
    baseline: sarif([result('py/high', 'known')]),
    head: sarif([result('py/high', 'known'), unsafe]),
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, 1);
  const output = run.output();
  assert.match(
    output,
    /::error::CodeQL critical result: py\/high%0D%0A::notice::forged%250A at pkg\/%25file%0A::warning::forged.py:3/u
  );
  assert.equal(
    output.split('\n').filter((line) => line.startsWith('::error::CodeQL '))
      .length,
    1
  );
  assert.doesNotMatch(output, /\n::(?:notice|warning)::/u);
  assert.doesNotMatch(output, /CodeQL high result: py\/high at pkg\/a.py/u);
});

test('a blocking result without a location is still identified', async (t) => {
  const run = harness(t, {
    analyses: [[{ category: '/language:python', id: 7 }]],
    baseline: sarif([]),
    head: sarif([{ ruleId: 'py/high', message: { text: 'private detail' } }]),
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, 1);
  assert.match(
    run.output(),
    /CodeQL high result: py\/high at unknown location/u
  );
  assert.doesNotMatch(run.output(), /private detail/u);
});

test('a cancelled-only analysis is skipped for the last completed main SHA', async (t) => {
  const cancelled = 'b'.repeat(40);
  const completed = 'c'.repeat(40);
  const run = harness(t, {
    analyses: [
      [
        { category: '/language:python', commit_sha: cancelled, id: 9 },
        { category: '/language:python', commit_sha: completed, id: 4 },
      ],
    ],
    baseline: sarif([result('py/high', 'h1'), result('py/critical', 'h3')]),
    runs: {
      [cancelled]: [
        {
          conclusion: 'cancelled',
          event: 'push',
          head_branch: 'main',
          head_sha: cancelled,
        },
      ],
      [completed]: [
        {
          conclusion: 'failure',
          event: 'workflow_dispatch',
          head_branch: 'main',
          head_sha: completed,
        },
      ],
    },
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, undefined, run.output());
  assert.ok(run.requests.some((url) => url.endsWith('/analyses/4')));
  assert.equal(
    run.requests.some((url) => url.endsWith('/analyses/9')),
    false
  );
  assert.match(run.output(), new RegExp(`baseline \\(${completed}\\)`));
  assert.doesNotMatch(run.output(), /exploit detail/u);
});

test('a failed upload at the target SHA cannot hide findings on another attempt', async (t) => {
  const target = 'b'.repeat(40);
  const predecessor = 'c'.repeat(40);
  const run = harness(t, {
    headSha: target,
    analyses: [
      [
        { category: '/language:python', commit_sha: target, id: 9 },
        { category: '/language:python', commit_sha: predecessor, id: 4 },
      ],
    ],
    baselines: {
      9: sarif([result('py/high', 'h1'), result('py/critical', 'h3')]),
      4: sarif([result('py/high', 'h1')]),
    },
    runs: {
      [target]: [
        {
          conclusion: 'failure',
          event: 'workflow_dispatch',
          head_branch: 'main',
          head_sha: target,
        },
      ],
    },
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, 1, run.output());
  assert.match(run.output(), /1 new high\/critical CodeQL result/u);
  assert.ok(run.requests.some((url) => url.endsWith('/analyses/4')));
  assert.ok(!run.requests.some((url) => url.endsWith('/analyses/9')));
});

test('the nightly scan, listed under security-checks.yaml, is a baseline', async (t) => {
  const nightly = 'd'.repeat(40);
  const pushOnly = 'e'.repeat(40);
  const run = harness(t, {
    analyses: [
      [
        { category: '/language:python', commit_sha: pushOnly, id: 8 },
        { category: '/language:python', commit_sha: nightly, id: 5 },
      ],
    ],
    baseline: sarif([result('py/high', 'h1'), result('py/critical', 'h3')]),
    runs: {
      [`codeql.yml|${pushOnly}`]: [],
      // A Security Checks push run never executes CodeQL.
      [`security-checks.yaml|${pushOnly}`]: [
        {
          conclusion: 'success',
          event: 'push',
          head_branch: 'main',
          head_sha: pushOnly,
        },
      ],
      [`codeql.yml|${nightly}`]: [],
      [`security-checks.yaml|${nightly}`]: [
        {
          conclusion: 'failure',
          event: 'schedule',
          head_branch: 'main',
          head_sha: nightly,
        },
      ],
    },
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, undefined, run.output());
  assert.ok(run.requests.some((url) => url.endsWith('/analyses/5')));
  assert.equal(
    run.requests.some((url) => url.endsWith('/analyses/8')),
    false
  );
  assert.ok(
    run.requests.some((url) =>
      url.includes(
        `/actions/workflows/security-checks.yaml/runs?head_sha=${nightly}`
      )
    )
  );
});

test('baseline paging is bounded', async (t) => {
  const run = harness(t, {
    analyses: Array.from({ length: 20 }, () => filler(100)),
    baseline: { runs: [] },
  });
  await main([run.dir, '/language:python']);
  assert.equal(process.exitCode, 1);
  assert.equal(
    run.requests.filter((url) => url.includes('/analyses?')).length,
    10
  );
});

test('missing, malformed or empty CodeQL output never passes', async (t) => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  for (const [label, files] of [
    ['empty directory', {}],
    ['non-sarif only', { 'python.json': '{"runs":[]}', 'notes.txt': 'x' }],
    ['malformed sarif', { 'python.sarif': '{"runs": [' }],
    ['sarif without runs', { 'python.sarif': '{}' }],
    ['sarif with empty runs', { 'python.sarif': '{"runs":[]}' }],
  ]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codeql-output-'));
    t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content);
    }
    await assert.rejects(
      main([dir, '/language:python']),
      /CodeQL output unavailable/u,
      label
    );
  }
  await assert.rejects(
    main([path.join(os.tmpdir(), 'codeql-missing-dir-x'), '/language:python']),
    /CodeQL output unavailable/u
  );
});

test('each baseline result covers only one occurrence, with exact paths first', () => {
  const a = result('py/high', 'shared', 'a.py');
  const b = result('py/high', 'shared', 'b.py');
  const compare = (now, removed = () => false) =>
    newHighFindings(sarif(now), sarif([a]), removed).map((f) => f.uri);
  assert.deepEqual(compare([b, a]), ['b.py']);
  assert.deepEqual(
    compare([b], (uri) => uri === 'a.py'),
    []
  );
  assert.deepEqual(compare([a, a]), ['a.py']);
  assert.deepEqual(compare([b]), ['b.py']);
  const indexed = structuredClone(a);
  indexed.locations[0].physicalLocation.artifactLocation = { index: 0 };
  const head = sarif([indexed]);
  head.runs[0].artifacts = [{ location: { uri: 'a.py' } }];
  assert.deepEqual(
    newHighFindings(head, sarif([a]), () => false),
    []
  );
});

const queueSha = 'b'.repeat(40);
const queueBase = 'c'.repeat(40);
const baseSha = 'a'.repeat(40);
const category = '/language:python';
const queueArgs = (dir) => [dir, category, '--queue-receipt', queueBase];
const stamp = '2026-01-01T01:00:00Z';

// Local output carries invocations. GitHub returns category with a trailing
// slash and rules in extensions, and can omit invocations.
function complete(results, local = true) {
  return {
    runs: [
      {
        automationDetails: { id: category + (local ? '' : '/') },
        tool: { driver: { name: 'CodeQL' }, extensions: [{ rules }] },
        ...(local ? { invocations: [{ executionSuccessful: true }] } : {}),
        versionControlProvenance: [{ revisionId: local ? queueSha : baseSha }],
        results,
      },
    ],
  };
}
function queueHarness(
  t,
  {
    baseline = complete([], false),
    head = complete([]),
    empty = false,
    cancelled = false,
    skipped = false,
    nightly = false,
    manual = false,
    early = false,
    missingBase = false,
    broken = false,
    missingOnly = false,
    proofAttempt = 1,
    proof = (value) => value,
  } = {}
) {
  const before = '2026-01-01T00:58:00Z';
  const finished = '2026-01-01T00:59:00Z';
  const workflow = nightly ? 'security-checks.yaml' : 'codeql.yml';
  const analysis = {
    category,
    id: 1,
    ref: 'refs/heads/main',
    results_count: 0,
    analysis_key: '.github/workflows/' + workflow + ':analyze',
    created_at: early ? before : stamp,
  };
  const producer = {
    id: 1,
    path: '.github/workflows/' + workflow,
    head_sha: baseSha,
    head_branch: 'main',
    run_attempt: 1,
    event: manual ? 'workflow_dispatch' : nightly ? 'schedule' : 'push',
    status: 'completed',
    conclusion: cancelled ? 'cancelled' : 'success',
    run_started_at: before,
    updated_at: stamp,
  };
  const jobs = [
    {
      name: (nightly ? 'codeql / ' : '') + 'Analyze (python)',
      run_id: 1,
      run_attempt: 1,
      head_sha: baseSha,
      status: 'completed',
      conclusion: 'success',
      steps: [
        {
          name: 'Verify stored CodeQL counts',
          conclusion: 'success',
        },
        {
          name: 'Perform CodeQL analysis',
          conclusion: skipped ? 'skipped' : 'success',
          started_at: before,
          completed_at: manual ? finished : stamp,
        },
        {
          name: 'Upload main CodeQL results',
          conclusion: (nightly && !manual) || skipped ? 'skipped' : 'success',
          started_at: stamp,
          completed_at: stamp,
        },
      ],
    },
  ];
  const value = proof(
    receipt({ ...analysis, commit_sha: baseSha }, complete([], false), false)
  );
  if (value)
    jobs.push({
      ...jobs[0],
      run_attempt: proofAttempt,
      steps: [],
      name: (nightly ? 'codeql / ' : '') + 'CodeQL counts ' + value,
    });
  const run = harness(t, {
    jobs,
    analyses: empty
      ? []
      : [
          [
            { ...analysis, commit_sha: 'e'.repeat(40) },
            ...(missingOnly
              ? []
              : [{ ...analysis, commit_sha: 'd'.repeat(40) }, analysis]),
          ],
        ],
    baseline,
    head,
    headSha: queueSha,
    runs: {
      ['security-checks.yaml|' + baseSha]: nightly ? [producer] : [],
      ['codeql.yml|' + baseSha]: nightly
        ? [{ ...producer, event: 'push', path: '.github/workflows/codeql.yml' }]
        : [producer],
    },
  });
  t.mock.method(
    require('node:child_process'),
    'spawnSync',
    (_cmd, args, options) => {
      if (args[0] === 'cat-file') {
        const [base, sha] = options.input.split('\n');
        assert.equal(base, queueBase);
        const type = sha === 'e'.repeat(40) ? sha + ' missing' : 'commit';
        return {
          status: broken ? 128 : 0,
          stdout:
            (missingBase ? base + ' missing' : 'commit') + '\n' + type + '\n',
        };
      }
      if (args[2] === 'e'.repeat(40)) return { status: 128 };
      return { status: args[2] === baseSha && args[3] === queueBase ? 0 : 1 };
    }
  );
  return run;
}
for (const [label, options] of [
  ['receipt from another attempt', { proofAttempt: 2 }],
  [
    'stored count mismatch',
    { baseline: complete([result('py/high', 'extra')], false) },
  ],
  ['missing receipt', { proof: () => null }],
  ['wrong receipt commit', { proof: (v) => v.replace(baseSha, queueSha) }],
  ['wrong receipt language', { proof: (v) => v.replace('python', 'actions') }],
  ['wrong receipt checksum', { proof: (v) => v.slice(0, -1) + 'x' }],
  ['missing baseline', { empty: true }],
  ['missing candidates only', { missingOnly: true }],
  ['broken repository', { broken: true }],
  ['missing base commit', { missingBase: true }],
  [
    'manual wrapper timestamp before upload',
    { nightly: true, manual: true, early: true },
  ],
  ['empty baseline', { baseline: { runs: [] } }],
  ['empty head', { head: { runs: [] } }],
  [
    'empty report',
    { head: { runs: [{ tool: { driver: { name: 'CodeQL' } }, results: [] }] } },
  ],
  ['skipped language', { skipped: true }],
  [
    'cancelled nightly and separate skipped push',
    { nightly: true, cancelled: true, skipped: true },
  ],
]) {
  test('queue refuses ' + label, async (t) => {
    const run = queueHarness(t, options);
    await assert.rejects(main(queueArgs(run.dir)), /unavailable|incomplete/i);
    assert.equal(run.output(), '');
  });
}
for (const [label, mutate] of [
  [
    'swapped category',
    (r) => {
      r.automationDetails.id = '/language:actions/';
    },
  ],
  [
    'missing invocation',
    (r) => {
      delete r.invocations;
    },
  ],
  [
    'failed invocation',
    (r) => {
      r.invocations[0].executionSuccessful = false;
    },
  ],
  [
    'empty rules',
    (r) => {
      r.tool.extensions = [];
    },
  ],
  [
    'wrong revision',
    (r) => {
      r.versionControlProvenance[0].revisionId = baseSha;
    },
  ],
]) {
  test('queue refuses ' + label, async (t) => {
    const head = complete([]);
    mutate(head.runs[0]);
    const run = queueHarness(t, { head });
    await assert.rejects(main(queueArgs(run.dir)), /incomplete/i);
    assert.equal(run.output(), '');
  });
}
for (const count of [0, 1]) {
  test(
    'real queue receipt binds both commits and discloses only counts, new=' +
      count,
    async (t) => {
      const run = queueHarness(t, {
        nightly: count === 0,
        head: complete(count ? [result('py/high', 'private')] : []),
      });
      await main(queueArgs(run.dir));
      assert.equal(
        run.output(),
        `compared ${baseSha} ${queueSha} /language:python ${count}`
      );
      assert.equal(process.exitCode, count ? 1 : undefined);
      assert.ok(run.requests.every((url) => !url.includes('d'.repeat(40))));
    }
  );
}

test('manual wrapper uses its separate upload after skipping a missing candidate', async (t) => {
  const run = queueHarness(t, { nightly: true, manual: true });
  await main(queueArgs(run.dir));
  assert.equal(run.output(), `compared ${baseSha} ${queueSha} ${category} 0`);
  assert.ok(run.requests.every((url) => !url.includes('e'.repeat(40))));
});

test('runner and stored counts must match, including duplicate locations and severity', () => {
  const results = [result('py/high', 'a'), result('py/critical', 'b')];
  const analysis = { commit_sha: baseSha, category, id: 23, results_count: 2 };
  const value = receipt(analysis, complete(results, false), false);
  assert.match(value, /^[a-f0-9]{40}:python:23:2:1:1:[a-f0-9]{64}$/u);
  assert.equal(
    receipt(analysis, complete([...results].reverse(), false), false),
    value
  );
  for (const fewer of [[], results.slice(1)]) {
    assert.throws(
      () => receipt(analysis, complete(fewer, false), false),
      /count mismatch/
    );
    assert.throws(
      () =>
        receipt(
          { ...analysis, results_count: fewer.length },
          complete(results, false),
          false
        ),
      /count mismatch/
    );
  }
  assert.notEqual(
    receipt(analysis, complete([results[0], results[0]], false), false),
    value
  );
  assert.notEqual(
    receipt(
      analysis,
      complete([result('py/high', 'a', 'b.py'), results[1]], false),
      false
    ),
    value
  );
});

test('receipt resolves nested rule IDs and indexed paths before hashing', () => {
  const analysis = { commit_sha: baseSha, category, id: 23, results_count: 1 };
  const item = result('py/high', 'a');
  const report = complete([item], false);
  const value = () => receipt(analysis, report, false);
  const expected = value();
  item.rule = { id: item.ruleId };
  delete item.ruleId;
  assert.equal(value(), expected);
  const run = report.runs[0];
  run.tool.extensions[0].rules = [
    { id: 'py/high', properties: { 'security-severity': '9.8' } },
  ];
  assert.notEqual(value(), expected);
  run.tool.extensions[0].rules = rules;
  run.artifacts = [{ location: { uri: 'pkg/a.py' } }];
  const loc = item.locations[0].physicalLocation;
  loc.artifactLocation = { index: 0 };
  assert.equal(value(), expected);
  loc.artifactLocation.uri = '';
  assert.equal(value(), expected);
  run.artifacts[0].location.uri = 'pkg/b.py';
  assert.notEqual(value(), expected);
});

test('record-main compares the actual upload against runner output before writing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-proof-'));
  const env = {
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: queueSha,
    GITHUB_REPOSITORY: 'example/platform',
    GITHUB_EVENT_NAME: 'schedule',
    UPLOAD_ID: 'a'.repeat(36),
    GITHUB_OUTPUT: path.join(dir, 'output'),
  };
  const saved = Object.entries(env).map(([k]) => [k, process.env[k]]);
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [k, v] of saved)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
  Object.assign(process.env, env);
  const results = [
    result('py/high', 'private'),
    result('py/critical', 'secret'),
  ];
  fs.writeFileSync(
    path.join(dir, 'input.sarif'),
    JSON.stringify(complete(results))
  );
  const analysis = {
    ref: env.GITHUB_REF,
    commit_sha: queueSha,
    id: 23,
    category,
    results_count: 2,
    sarif_id: env.UPLOAD_ID,
  };
  let stored;
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(line));
  const root =
    'https://api.github.com/repos/example/platform/code-scanning/analyses';
  let listed = analysis;
  t.mock.method(global, 'fetch', async (url) => {
    if (String(url) === root + '/23')
      return { ok: true, json: async () => stored };
    assert.equal(String(url), root + '?sarif_id=' + env.UPLOAD_ID);
    return { ok: true, json: async () => [listed] };
  });
  const execute = () => main([dir, category, '--record-main']);
  for (const change of [
    { sarif_id: 'b'.repeat(36) },
    { commit_sha: baseSha },
    { category: '/language:actions' },
    { ref: 'refs/heads/other' },
  ]) {
    listed = { ...analysis, ...change };
    await assert.rejects(execute, /Wrong analysis/);
    assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false);
  }
  listed = analysis;
  const processed = (items) => {
    const report = complete(items, false);
    report.runs[0].versionControlProvenance = [
      { revisionId: queueSha, branch: env.GITHUB_REF },
    ];
    return report;
  };
  for (const subset of [[], results.slice(1), [results[0], results[0]]]) {
    stored = processed(subset);
    await assert.rejects(execute);
    assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false);
    assert.deepEqual(lines, []);
  }
  stored = processed(results);
  stored.runs[0].versionControlProvenance[0].branch = 'refs/heads/other';
  await assert.rejects(execute, /incomplete/i);
  assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false);
  stored.runs[0].versionControlProvenance[0].branch = env.GITHUB_REF;
  await execute();
  assert.deepEqual(lines, [receipt(analysis, stored, false)]);
  assert.equal(
    fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'),
    'python=' + lines[0] + '\n'
  );
});
