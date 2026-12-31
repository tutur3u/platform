// Runs on main after a fresh Type Check. Compares the files the compiler opens
// with the closure behind each digest, and lists the results that may be
// stored. A workspace that opens anything else is left out, and so is every
// workspace whose closure contains it.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { machineDigests } = require('./turbo-machine-digest');
const { strictTasks: output } = require('./turbo-snapshot');
const { strictDigests, currentToolchain } = require('./turbo-snapshot-strict');

const run = promisify(execFile);

function configFile(target) {
  return target.endsWith('.json') ? target : path.join(target, 'tsconfig.json');
}

// The projects a command checks, including those a `--build` run follows.
function projectsOf(directory, { program, args }) {
  // Meet's program always runs `tsc --build`.
  const words = program?.endsWith('/type-check.cjs') ? ['--build'] : args;
  const at = words.findIndex((word) => word === '-p' || word === '--project');
  const build = words.some((word) => word === '-b' || word === '--build');
  const named = words.filter((word) => word.endsWith('.json'));
  const roots =
    at >= 0 ? [words[at + 1]] : build && named.length ? named : ['.'];
  const projects = new Set(
    roots.map((root) => configFile(path.resolve(directory, root)))
  );
  if (build)
    for (const project of projects) {
      const [, list = ''] =
        /"references"\s*:\s*\[([^\]]*)\]/.exec(
          fs.readFileSync(project, 'utf8')
        ) ?? [];
      for (const [, target] of list.matchAll(/"path"\s*:\s*"([^"]+)"/g))
        projects.add(configFile(path.resolve(path.dirname(project), target)));
    }
  return [...projects];
}

// Prints the program without checking or writing anything.
async function listFiles(root, project) {
  const { stdout } = await run(
    path.join(root, 'node_modules/.bin/tsc'),
    ['-p', project, '--listFilesOnly'],
    { cwd: path.dirname(project), maxBuffer: 1 << 28, timeout: 120000 }
  );
  return stdout.split('\n').filter(Boolean);
}

// Installed packages are fixed by bun.lock. Links into workspaces are not, so
// follow each link before deciding which kind a file is.
function outside(root, dir, files, covers, real) {
  return files.find((file) => {
    if (!real.has(file)) {
      const target = path.relative(root, fs.realpathSync(file));
      real.set(file, target.split(path.sep).join('/'));
    }
    const target = real.get(file);
    if (/^(?:(?:apps|packages)\/[^/]+\/)?node_modules\//.test(target))
      return false;
    return target.startsWith('../') || !covers(dir, target);
  });
}

async function audit({ cwd, toolchain, list = listFiles, workers }) {
  const root = fs.realpathSync(cwd);
  const { digests, refused, covers } = strictDigests({ cwd: root, toolchain });
  const failed = new Map(refused);
  const real = new Map();
  const queue = [...digests.keys()];
  async function work() {
    for (let dir = queue.pop(); dir; dir = queue.pop()) {
      try {
        const files = [];
        for (const command of digests.get(dir).commands)
          for (const project of projectsOf(path.join(root, dir), command))
            files.push(...(await list(root, project)));
        const extra = outside(root, dir, files, covers, real);
        if (extra) failed.set(dir, 'reads ' + path.relative(root, extra));
        else if (!files.length) failed.set(dir, 'lists no files');
      } catch (error) {
        failed.set(dir, 'cannot list files: ' + error.message.slice(0, 200));
      }
    }
  }
  await Promise.all(
    Array.from({ length: workers ?? os.availableParallelism() }, work)
  );
  const passed = new Map();
  for (const [dir, { digest, dirs }] of digests) {
    const cause = [...dirs].find(
      (name) => failed.has(name) && !refused.has(name)
    );
    if (cause && !failed.has(dir)) failed.set(dir, 'depends on ' + cause);
    if (!cause) passed.set(dir, digest);
  }
  return { passed, failed };
}

// The summary is written by the run that produced the results, so its hashes
// belong to exactly these tasks. A second dry run could compute others, and an
// archive names a workspace but not whether its task passed.
function storable(summary, passed, machine = new Map()) {
  const { execution, tasks } = summary;
  if (execution?.exitCode !== 0 || !Array.isArray(tasks) || !tasks.length)
    throw new Error('Incomplete Type Check');
  const result = {};
  for (const task of tasks) {
    if (
      task.task !== 'type-check' ||
      task.cache?.status !== 'MISS' ||
      task.execution?.exitCode !== 0 ||
      !/^[0-9a-f]{16}$/.test(task.hash) ||
      !passed.has(task.directory)
    )
      continue;
    result[task.hash] = {
      workspace: task.directory,
      digest: passed.get(task.directory),
      ...(machine.has(task.directory) && {
        machine: machine.get(task.directory).digest,
      }),
    };
  }
  return result;
}

// Our own machines compare a second digest. Pull requests must not lose their
// results when it cannot be computed.
function forMachines(cwd, { node, bun }) {
  try {
    return machineDigests({ cwd, node, bun });
  } catch (error) {
    console.warn('No results for machines: ' + error.message);
    return new Map();
  }
}

async function main(cwd = process.cwd()) {
  const runs = path.join(cwd, '.turbo/runs');
  const names = fs.readdirSync(runs).filter((name) => name.endsWith('.json'));
  if (names.length !== 1) throw new Error('Expected one run summary');
  const { stdout } = await run(
    'git',
    ['status', '--porcelain', '--untracked-files=no'],
    { cwd }
  );
  // The digest describes HEAD, so the checked files must be those of HEAD.
  if (stdout.trim()) throw new Error('Tracked files changed during the check');
  const toolchain = currentToolchain();
  const { passed, failed } = await audit({ cwd, toolchain });
  for (const [dir, reason] of [...failed].sort())
    console.log('Not stored: ' + dir + ': ' + reason);
  const tasks = storable(
    JSON.parse(fs.readFileSync(path.join(runs, names[0]), 'utf8')),
    passed,
    forMachines(cwd, toolchain)
  );
  fs.writeFileSync(path.join(cwd, output), JSON.stringify(tasks), {
    flag: 'wx',
  });
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, 'ready=true\n');
  console.log('May be stored: ' + Object.keys(tasks).length + ' results');
}

module.exports = { audit, storable, projectsOf };

if (require.main === module)
  main().catch((error) => {
    console.warn('No Type Check results will be stored: ' + error.message);
  });
