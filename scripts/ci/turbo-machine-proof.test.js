const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  dependency,
  direct,
  fetchResults,
  prove,
} = require('./turbo-machine-proof');
const { names } = require('./turbo-snapshot-watch');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');

const root = path.resolve(__dirname, '../..');
const commit = 'c'.repeat(40);
const run = 52_000_000_000;
const machine = 'v1-' + 'd'.repeat(64);
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keys = [
  publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
];

function snapshot(tasks) {
  const body = JSON.stringify({
    version: 3,
    scope: 'main',
    family: 'type-check',
    run,
    commit,
    expires: Date.now() + 71 * 60 * 60 * 1000,
    tasks,
  });
  const signature = sign(null, Buffer.from(body), privateKey);
  return Buffer.from(
    JSON.stringify({
      index: { body, signature: signature.toString('base64') },
      files: [],
    })
  );
}

const tasks = {
  a: { workspace: dependency.workspace, machine },
  b: { workspace: dependency.dependent, machine },
};

async function verifier() {
  const real =
    await import('../../packages/sdk/src/cli/shared-cache-snapshot.ts');
  return {
    verifySnapshot: (data, id) => real.verifySnapshot(data, id, { keys }),
  };
}

const summary = (count) =>
  `Reused from main's Linux check of ${commit}: ${count} of 9 workspaces.`;

// Answers like the machine check, by what the files hold when it is called.
async function attempt(t, changes = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-proof-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const sources = {};
  for (const { file } of [dependency, direct]) {
    sources[file] = fs.readFileSync(path.join(root, file), 'utf8');
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), sources[file]);
  }
  const said = [];
  let clean = 0;
  const check = () => {
    const text = (file) => fs.readFileSync(path.join(cwd, file), 'utf8');
    if (text(direct.file) !== sources[direct.file])
      return (
        changes.direct ?? {
          status: 2,
          output: "src/vault-state.ts(140,14): error TS2322: Type 'string'",
        }
      );
    if (text(dependency.file) !== sources[dependency.file])
      return (
        changes.dependency ?? {
          status: 2,
          output:
            'src/vault-state.ts(7,3): error TS2305: Module has no exported member verifyKeyLog',
        }
      );
    clean++;
    return changes[clean] ?? { status: 0, output: summary(8) };
  };
  const result = prove({
    cwd,
    run,
    data: snapshot(changes.tasks ?? tasks),
    say: (line) => said.push(line),
    check,
    verifier: await verifier(),
  });
  const restored = () => {
    for (const [file, text] of Object.entries(sources))
      assert.equal(fs.readFileSync(path.join(cwd, file), 'utf8'), text);
  };
  return { result, said, restored };
}

test('the proof reports the reuse and both planted errors', async (t) => {
  const { result, said, restored } = await attempt(t);
  await result;
  restored();
  assert.deepEqual(said, [
    'Changed results are refused.',
    `Unchanged checkout of ${commit}: reused 8 of 9.`,
    'An uncommitted error is found.',
    'An error caused by a dependency is found.',
    'Unchanged again: reused 8 of 9.',
  ]);
});

for (const [name, changes, message] of [
  [
    'nothing was reused',
    { 1: { status: 0, output: 'Checking everything: x.' } },
    /unchanged checkout/,
  ],
  [
    'the count is zero',
    { 1: { status: 0, output: summary(0) } },
    /unchanged checkout/,
  ],
  [
    'an error was missed',
    { direct: { status: 0, output: summary(8) } },
    /uncommitted error/,
  ],
  [
    'another failure hides the planted one',
    { dependency: { status: 2, output: 'out of memory' } },
    /dependency/,
  ],
  [
    'a full check found the error',
    {
      direct: {
        status: 2,
        output:
          'Checking everything: x.\nsrc/vault-state.ts(1,1): error TS2322: x',
      },
    },
    /uncommitted error/,
  ],
  [
    'the first run spoiled the second one',
    { 2: { status: 0, output: summary(3) } },
    /second unchanged run/,
  ],
  [
    'main has no result for the planted workspace',
    { tasks: { a: tasks.a } },
    /has a result for apps/,
  ],
])
  test('the proof fails if ' + name, async (t) => {
    const { result, restored } = await attempt(t, changes);
    await assert.rejects(result, message);
    restored();
  });

test('only signed results of main with a good verdict are used', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'machine-fetch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const main = {
    head_branch: 'main',
    head_repository_id: 1,
    repository_id: 1,
  };
  const now = new Date().toISOString();
  const fetchFrom = async (entries) => {
    const send = async (url) => {
      if (/\/artifacts\/\d+\/zip$/.test(url)) {
        assert.match(url, /\/7\/zip$/);
        return new Response(snapshot(tasks));
      }
      const { pathname, searchParams } = new URL(url);
      if (pathname.endsWith('/runs'))
        return Response.json({
          workflow_runs: [
            {
              id: run,
              event: 'push',
              status: 'completed',
              conclusion: 'success',
              run_attempt: 1,
              run_started_at: now,
              created_at: now,
            },
          ],
        });
      const found = entries.filter(
        ({ name }) => name === searchParams.get('name')
      );
      return Response.json({ total_count: found.length, artifacts: found });
    };
    return fetchResults({ GH_TOKEN: 'x' }, path.join(dir, 'results.json'), {
      send,
      unzip: (_command, _args, { input }) => input,
      verifier: await verifier(),
    });
  };
  const entry = (name, id, changes = {}) => ({
    id,
    name,
    expired: false,
    size_in_bytes: 1,
    workflow_run: { id: run, ...main, ...changes },
  });
  const results = (id, changes) =>
    entry('turbo-snapshot-type-check', id, changes);
  const good = entry(names.good, 1);
  assert.deepEqual(
    await fetchFrom([
      good,
      results(5, { head_repository_id: 2 }),
      results(6, { id: run + 1 }),
      results(7),
    ]),
    { run, commit }
  );
  await assert.rejects(fetchFrom([results(7)]), /no good verdict/);
  await assert.rejects(
    fetchFrom([good, entry(names.stop, 2), results(7)]),
    /stopped/
  );
  await assert.rejects(
    fetchFrom([good, results(6, { id: run + 1 })]),
    /no results with a good verdict/
  );
});

test('the proof is started by hand and holds nothing to protect', () => {
  const workflows = readAllWorkflows();
  const { on, permissions, jobs } = workflows['turbo-machine-proof.yaml'];
  assert.deepEqual(Object.keys(on), ['workflow_dispatch']);
  assert.deepEqual(permissions, {});
  assert.deepEqual(Object.keys(jobs), ['proof']);
  const { proof } = jobs;
  assert.deepEqual(proof.permissions, { actions: 'read', contents: 'read' });
  assert.equal(proof.environment, undefined);
  assert.equal(proof['runs-on'], 'ubuntu-latest');
  assert.doesNotMatch(JSON.stringify(jobs), /secrets\.|vars\./);
  // Only the steps that ask GitHub for results and verdicts see the token.
  assert.deepEqual(
    proof.steps
      .filter((step) => JSON.stringify(step).includes('github.token'))
      .map(({ id }) => id),
    ['main', 'prove']
  );
  const version = (job) =>
    job.steps.find(({ uses }) => uses?.startsWith('actions/setup-node@')).with[
      'node-version'
    ];
  assert.equal(
    version(proof),
    version(workflows['type-check.yaml'].jobs['type-check'])
  );
  const users = Object.entries(workflows)
    .filter(([, workflow]) =>
      JSON.stringify(workflow).includes('turbo-machine-')
    )
    .map(([file]) => file);
  assert.deepEqual(users, ['turbo-machine-proof.yaml']);
});
