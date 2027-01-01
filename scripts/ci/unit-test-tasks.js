// Starts allowed unit test tasks and reads their results from Turbo's own
// summary. The three users are shards on main, shards of pull requests and the
// recording job, which must all run the same command.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { args } = require('./unit-test-inputs');

const work = path.join('.turbo', 'unit-tests');
const summaries = path.join('.turbo', 'runs');

function taskCommand(names) {
  if (!names.length) throw new Error('No unit test task');
  return [
    'turbo:local',
    'run',
    'test',
    '--concurrency=1',
    // Every task leaves a result, even after another one failed.
    '--continue=always',
    // Never take a result from Turbo's own cache.
    '--force',
    '--summarize',
    ...names.map((name) => `--filter=${name}`),
    '--',
    ...args,
  ];
}

// Maps each workspace to the exit code of its test task. A task without a
// complete result is left out.
function taskResults(root) {
  const dir = path.join(root, summaries);
  const codes = new Map();
  if (!fs.existsSync(dir)) return codes;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const { tasks } = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    for (const { task, directory, cache, execution } of tasks ?? []) {
      if (task !== 'test' || !Number.isInteger(execution?.exitCode)) continue;
      if (cache?.status === 'HIT') throw new Error('Unexpected cache hit');
      if (codes.has(directory)) throw new Error('Task ran twice');
      codes.set(directory, execution.exitCode);
    }
  }
  return codes;
}

// The digest describes HEAD, so the tracked files must be those of HEAD.
function assertUnchanged(root) {
  const changed = execFileSync(
    'git',
    ['status', '--porcelain', '--untracked-files=no'],
    { cwd: root, encoding: 'utf8' }
  );
  if (changed.trim()) throw new Error('Tracked files changed');
}

module.exports = { taskCommand, taskResults, assertUnchanged, work, summaries };
