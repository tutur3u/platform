// Runs on main beside the test shards. Repeats the allowed tasks under strace
// and offers a result for signing only if everything that this very run read is
// part of its digest. The shards of the same commit must pass the task too.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  findBun,
  unitTestEnvironment,
  unitTestToolchain,
} = require('./unit-test-environment');
const { allowed, undeclared, unitTestDigests } = require('./unit-test-inputs');
const durations = require('./test-shard-durations.json');
const { planShards } = require('./test-shards');
const {
  coverageFiles,
  coveragePath,
  maxFileBytes,
} = require('./unit-test-store');
const {
  assertUnchanged,
  taskCommand,
  taskResults,
  work,
} = require('./unit-test-tasks');

const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";

// Turbo finds this `bun` first in PATH. It traces only `bun run test` in a
// workspace, with the exact environment and arguments that Turbo gives the
// task. Vitest's shared cache is emptied so that a task cannot read what an
// earlier one left there.
function shim({ bin, out, bun, node, root }) {
  const recorder = [node, path.join(root, 'scripts/ci/test-reads.js')].map(
    quote
  );
  return `#!/bin/bash
real=${quote(bun)}
own=${quote(`:${bin}:`)}
PATH=":$PATH:"
while [[ "$PATH" == *"$own"* ]]; do PATH="\${PATH/"$own"/:}"; done
PATH="\${PATH#:}"
PATH="\${PATH%:}"
if [[ "$1" != run || "$2" != test || "$PWD" != ${quote(root)}/* ]]; then exec "$real" "$@"; fi
name="\${PWD#${root}/}"
name="\${name//\\//__}"
rm -rf -- ${quote(path.join(root, 'node_modules/.vitest-cache'))}
strace -f -q -y --seccomp-bpf \\
  -e trace=%file,fchdir,getdents,getdents64,connect,socket,io_uring_setup \\
  -e inject=io_uring_setup:error=ENOSYS \\
  -o "|${recorder.join(' ')} ${quote(out)}/$name.json ${quote(root)}" \\
  "$real" "$@"
`;
}

// Refuses to go on if this strace prints calls in another form.
function checkRecorder({ root, out, options, env }) {
  const probe = path.join(out, 'probe');
  fs.writeFileSync(
    probe,
    '#!/bin/bash\ncat package.json > /dev/null; ls src > /dev/null; test -e not-there; perl -e "syscall(425, 1, 0)"; true\n',
    { mode: 0o755 }
  );
  const result = spawnSync(
    'bash',
    ['--norc', '-c', shim({ ...options, bun: probe }), 'bun', 'run', 'test'],
    { cwd: path.join(root, 'packages/types'), stdio: 'inherit', env }
  );
  const file = path.join(out, 'packages__types.json');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    result.status !== 0 ||
    record.blocked !== 1 ||
    Object.keys(record.problems).length ||
    !record.read.includes('packages/types/package.json') ||
    !record.list.includes('packages/types/src') ||
    !record.missing.includes('packages/types/not-there')
  )
    throw new Error('The recorder does not understand this strace');
  fs.rmSync(file);
  fs.rmSync(probe);
}

function coverageOf(root, dir) {
  const files = {};
  for (const name of coverageFiles) {
    const file = coveragePath(root, dir, name);
    if (!fs.existsSync(file)) continue;
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size > maxFileBytes)
      throw new Error('unusable coverage file ' + name);
    files[name] = fs.readFileSync(file, 'utf8');
  }
  if (!Object.keys(files).length) throw new Error('no coverage');
  return files;
}

// Splits the tasks into results that may be signed and reasons against others.
function collect({ root, out, state, codes }) {
  const results = {};
  const refused = new Map(state.refused);
  for (const [dir, { digest }] of state.digests) {
    try {
      if (codes.get(dir) !== 0) throw new Error('did not pass under strace');
      const file = path.join(out, dir.replace('/', '__') + '.json');
      if (!fs.existsSync(file)) throw new Error('no record');
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      const reason = undeclared(record, dir, state);
      if (reason) throw new Error(reason);
      results[dir] = {
        task: 'test',
        part: '1/1',
        digest,
        files: coverageOf(root, dir),
      };
    } catch (error) {
      refused.set(dir, error.message);
    }
  }
  return { results, refused };
}

// The workspaces that one of `total` recording machines takes, balanced by the
// usual time of their tests.
function shareOf(index, total, root) {
  const packages = allowed.map((dir) => {
    const file = path.join(root, dir, 'package.json');
    const { name } = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { name: dir, weight: durations[name] ?? 120 };
  });
  return planShards(packages, total)[index].packages;
}

function main(env, root = path.resolve(__dirname, '../..')) {
  const out = path.join(env.RUNNER_TEMP, 'unit-test-reads');
  const bin = path.join(out, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  assertUnchanged(root);
  const state = unitTestDigests({
    cwd: root,
    toolchain: unitTestToolchain(env),
    only: shareOf(Number(env.RECORDER), Number(env.RECORDERS), root),
  });
  const clean = unitTestEnvironment(env);
  const bun = findBun(env);
  const options = { bin, out, bun, node: process.execPath, root };
  checkRecorder({ root, out, options, env: clean });
  fs.writeFileSync(path.join(bin, 'bun'), shim(options), { mode: 0o755 });
  const names = [...state.digests.values()].map(({ name }) => name);
  spawnSync(bun, taskCommand(names), {
    cwd: root,
    stdio: 'inherit',
    env: { ...clean, PATH: bin + path.delimiter + clean.PATH },
  });
  assertUnchanged(root);
  const { results, refused } = collect({
    root,
    out,
    state,
    codes: taskResults(root),
  });
  const lines = [
    ...Object.keys(results).map((dir) => 'Offered: ' + dir),
    ...[...refused].map(([dir, reason]) => `Not offered: ${dir}: ${reason}`),
  ];
  console.log(lines.join('\n'));
  if (env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n');
  fs.mkdirSync(path.join(root, work), { recursive: true });
  fs.writeFileSync(
    path.join(root, work, 'candidate.json'),
    JSON.stringify({ results }),
    { flag: 'wx' }
  );
}

module.exports = { shim, collect, shareOf };

if (require.main === module)
  try {
    main(process.env);
  } catch (error) {
    console.log(
      '::warning title=No unit test results offered::' + error.message
    );
  }
