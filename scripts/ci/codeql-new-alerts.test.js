// The trusted CodeQL new-alert gate. codeql.yml reads this script from the
// pull request's base commit (HEAD^1 of the merge ref), so it must be on main
// before the CodeQL workflow can tell new findings from pre-existing ones.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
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

function harness(t, { analyses, baseline, baselines, head, headSha, runs }) {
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
