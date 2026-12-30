// Runs a shard's allowed tasks apart from the others, in the fixed environment.
// On main every task runs and leaves evidence for the watcher. On a pull
// request `compare` runs every task and reports what would have been reused,
// and `reuse` skips tasks that main passed with the same digest.
const fs = require('node:fs');
const path = require('node:path');
const { policy } = require('./turbo-snapshot');
const {
  unitTestEnvironment,
  unitTestToolchain,
} = require('./unit-test-environment');
const { describe } = require('./unit-test-lookup');
const { unitTestDigests } = require('./unit-test-inputs');
const { coveragePath, newestPerWorkspace, open } = require('./unit-test-store');
const {
  assertUnchanged,
  summaries,
  taskCommand,
  taskResults,
  work,
} = require('./unit-test-tasks');

function roleOf(env, event) {
  // A second attempt is how a person asks for a fresh run.
  if (env.GITHUB_RUN_ATTEMPT !== '1') return undefined;
  if (!['compare', 'reuse'].includes(env.UNIT_TEST_REUSE)) return undefined;
  const scope = policy(env, event);
  if (scope === 'main' && env.GITHUB_EVENT_NAME === 'push') return 'main';
  return scope?.startsWith('pr-') ? 'pull request' : undefined;
}

// Returns the workspaces that main passed with the digest of this checkout.
function matches({ root, publicKey, digests, now, log }) {
  const folder = path.join(root, work, 'results');
  const found = new Map();
  if (!fs.existsSync(folder)) return found;
  try {
    const contents = fs.readdirSync(folder).map((name) => {
      const file = fs.readFileSync(path.join(folder, name));
      const content = open(file, publicKey, now);
      if (!content.good) throw new Error('Watcher: ' + content.reason);
      log(describe(content));
      return content;
    });
    const newest = newestPerWorkspace(contents);
    for (const [dir, { digest }] of digests) {
      const result = newest.get(dir);
      if (result?.files && result.digest === digest) found.set(dir, result);
    }
  } catch (error) {
    log('Ignoring stored unit test results: ' + error.message);
    return new Map();
  }
  return found;
}

function restore(root, dir, { files }) {
  const folder = path.dirname(coveragePath(root, dir, 'x'));
  if (fs.existsSync(folder)) throw new Error('Coverage already exists');
  const staged = folder + '-restored';
  fs.mkdirSync(staged);
  for (const [name, text] of Object.entries(files))
    fs.writeFileSync(path.join(staged, name), text, { flag: 'wx' });
  fs.renameSync(staged, folder);
}

function plan({ root, shard, env, toolchain, now = Date.now(), log }) {
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const role = roleOf(env, event);
  if (!role || !shard.lanes) return undefined;
  assertUnchanged(root);
  const clean = unitTestEnvironment(env);
  const { digests, refused } = unitTestDigests({
    cwd: root,
    toolchain: toolchain ?? unitTestToolchain(env),
  });
  for (const [dir, reason] of refused) log(`Not reusable: ${dir}: ${reason}`);
  const byName = new Map(
    [...digests].map(([dir, { name, digest }]) => [name, { dir, digest }])
  );
  const mine = new Map(
    shard.packages.flatMap((name) =>
      byName.has(name) ? [[byName.get(name).dir, byName.get(name).digest]] : []
    )
  );
  const lanes = shard.lanes.map((names) =>
    names.filter((name) => !byName.has(name))
  );
  if (lanes.some((names) => !names.length)) throw new Error('Empty lane');
  const known =
    role === 'main'
      ? new Map()
      : matches({
          root,
          publicKey: env.UNIT_TEST_PUBLIC_KEY,
          digests: new Map([...mine].map(([dir, digest]) => [dir, { digest }])),
          now,
          log,
        });
  fs.rmSync(path.join(root, summaries), { recursive: true, force: true });
  const reused = new Set();
  if (role !== 'main' && env.UNIT_TEST_REUSE === 'reuse')
    for (const [dir, result] of known)
      try {
        restore(root, dir, result);
        reused.add(dir);
      } catch (error) {
        log(`Running ${dir}: ${error.message}`);
      }
  const commands = shard.lanes.map((names) => {
    const fresh = names.filter(
      (name) => byName.has(name) && !reused.has(byName.get(name).dir)
    );
    return fresh.length ? taskCommand(fresh) : undefined;
  });
  return { role, clean, lanes, commands, mine, known, reused };
}

// Runs after the tests and never changes their outcome.
function finish({ root, shard, env, state, log }) {
  const { role, mine, known, reused } = state;
  const codes = taskResults(root);
  const results = {};
  for (const [dir, digest] of mine) {
    const code = codes.get(dir);
    const skipped = reused.has(dir);
    results[dir] = {
      digest,
      code: code ?? null,
      known: known.has(dir),
      skipped,
    };
    if (role === 'main') continue;
    const outcome = skipped
      ? 'reused'
      : (code === 0 ? 'passed' : code ? 'FAILED' : 'no result') +
        (known.has(dir) ? ', would have been reused' : ', no stored result');
    const { run, commit } = known.get(dir) ?? {};
    const origin = run ? ` (main run ${run}, commit ${commit})` : '';
    const line = `Unit tests of ${dir}: ${outcome}${origin}`;
    log(line);
    if (env.GITHUB_STEP_SUMMARY)
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, line + '\n\n');
    if (code && known.has(dir))
      log(
        `::warning title=Stored unit test result was wrong::${dir} ${digest}`
      );
  }
  // The digest is only right if no test changed a tracked file.
  assertUnchanged(root);
  // One name per shard, so that the watcher can put them in one folder.
  const index = Number(shard.part.split('/')[0]) - 1;
  const file = path.join(root, work, `evidence-${index}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({ role, mode: env.UNIT_TEST_REUSE, results }),
    { flag: 'wx' }
  );
}

// Any error here means that the shard runs as if reuse did not exist.
function prepare(options) {
  const log = options.log ?? console.log;
  try {
    const state = plan({ ...options, log });
    if (!state) return undefined;
    return {
      env: state.clean,
      commands: state.commands,
      shard: { ...options.shard, lanes: state.lanes },
      finish() {
        try {
          finish({ ...options, state, log });
        } catch (error) {
          log('No unit test evidence: ' + error.message);
        }
      },
    };
  } catch (error) {
    log('Unit test reuse is off for this shard: ' + error.message);
    return undefined;
  }
}

module.exports = { prepare, roleOf };
