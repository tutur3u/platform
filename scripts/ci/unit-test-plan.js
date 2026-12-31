// Runs on main before the recording machines. Leaves out workspaces for which
// pull requests still find a signed result with today's digest. Without a
// readable answer, or after a stop, everything is recorded.
const fs = require('node:fs');
const path = require('node:path');
const { unitTestToolchain } = require('./unit-test-environment');
const { assertNotStopped, storedResults } = require('./unit-test-lookup');
const { client } = require('./unit-test-github');
const { unitTestDigests } = require('./unit-test-inputs');
const { newestPerWorkspace } = require('./unit-test-store');
const { machinesNeeded } = require('./unit-test-turn');
const durations = require('./test-shard-durations.json');
const { planShards } = require('./test-shards');

const usualSeconds = 120;
// Above this much usual test time, two machines share the recordings.
const oneMachineSeconds = 300;

async function missing({ digests, github, publicKey, now, log = console.log }) {
  let known = new Map();
  try {
    await assertNotStopped(github);
    const files = await storedResults({ github, publicKey, now });
    known = newestPerWorkspace(files.map(({ content }) => content));
  } catch (error) {
    log('Recording everything: ' + error.message);
  }
  return [...digests]
    .filter(([dir, { digest }]) => known.get(dir)?.digest !== digest)
    .map(([dir]) => dir);
}

// The matrix of the recording job, or undefined if there is nothing to do.
function machines(dirs, digests) {
  if (!dirs.length) return undefined;
  const packages = dirs.map((dir) => ({
    name: dir,
    weight: durations[digests.get(dir).name] ?? usualSeconds,
  }));
  const seconds = packages.reduce((sum, { weight }) => sum + weight, 0);
  const total = dirs.length > 1 && seconds > oneMachineSeconds ? 2 : 1;
  return {
    include: planShards(packages, total).map(({ packages: own }, recorder) => ({
      recorder,
      workspaces: own.join(' '),
    })),
  };
}

async function main(env, root = path.resolve(__dirname, '../..')) {
  const { digests, refused } = unitTestDigests({
    cwd: root,
    toolchain: unitTestToolchain(env),
  });
  for (const [dir, reason] of refused)
    console.log(`Not recorded: ${dir}: ${reason}`);
  const github = client(env.GH_TOKEN);
  const dirs = await missing({
    digests,
    github,
    publicKey: env.UNIT_TEST_PUBLIC_KEY,
    now: Date.now(),
  });
  const line = 'Unit tests to record: ' + (dirs.join(', ') || 'none');
  const matrix = machines(dirs, digests);
  // Asked last, right before the recording machines could start.
  const busy = matrix && (await machinesNeeded({ github }));
  const note = busy ?? line;
  console.log(note);
  fs.appendFileSync(env.GITHUB_OUTPUT, 'note=' + note + '\n');
  if (matrix && !busy)
    fs.appendFileSync(
      env.GITHUB_OUTPUT,
      'matrix=' + JSON.stringify(matrix) + '\n'
    );
}

module.exports = { missing, machines };

if (require.main === module)
  main(process.env).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
