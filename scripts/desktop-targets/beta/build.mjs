import { serviceTests } from './service-tests.mjs';
import { writeEngineRecord, verifyEngineRecord } from './engine-record.mjs';
import { recordInputs } from './inputs.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { sharedInputs } from '../../desktop-canary/prepare.mjs';
import { assertSource } from '../../desktop-stable/source-pin.mjs';
import {
  assertOff,
  assertSafeguards,
} from '../../desktop-stable/safeguards.mjs';
import { requireIdentity, versionOf } from './identity.mjs';
import {
  checkStarts,
  prepareLumen,
  preparePages,
  windowsLumen,
} from './windows-lumen.mjs';

const source = '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b';
const target = process.argv[2];
const win = target === 'windows';
const platform = win ? 'win32' : 'linux';
const serviceTarget = target + '-x64';
const serviceVersion = versionOf(serviceTarget);
const { env } = process;
function windowsTool(root, ...parts) {
  assert.ok(root && isAbsolute(root));
  const file = join(root, ...parts);
  assert.ok(existsSync(file), 'Missing Windows tool ' + file);
  return file;
}
const systemTool = (name) => windowsTool(env.SystemRoot, 'System32', name);
const shell = win
  ? windowsTool(env.ProgramFiles, 'PowerShell', '7', 'pwsh.exe')
  : 'bash';
const gitProgram = win
  ? windowsTool(env.ProgramFiles, 'Git', 'cmd', 'git.exe')
  : 'git';
if (win) {
  // Git Bash puts its Unix utilities ahead of Windows tools in child processes.
  env.PATH = [
    dirname(systemTool('tar.exe')),
    dirname(gitProgram),
    dirname(process.execPath),
    env.PATH,
  ].join(';');
  env.BETA_NODE = process.execPath;
}
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const digest = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');
const tools = import.meta.dirname;
const stable = resolve(tools, '../../desktop-stable');
const pins = json(resolve(tools, '../../lumen-release/runtimes.json'));
const run = (cwd, file, args, timeout = 900000) =>
  execFileSync(file, args, { cwd, stdio: 'inherit', timeout });
const git = (cwd, ...args) =>
  execFileSync(gitProgram, args, {
    cwd,
    encoding: 'utf8',
    timeout: 240000,
  }).trim();
const event = json(env.GITHUB_EVENT_PATH);
assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(env.HOST_TYPE, 'github-hosted');
assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
if (env.GITHUB_REF === 'refs/heads/feat/desktop-native-beta') {
  assert.equal(target, 'linux');
  assert.equal(event.inputs.target, 'linux');
} else {
  assert.equal(env.GITHUB_REF, 'refs/heads/feat/desktop-native-beta-windows');
  assert.equal(target, 'windows');
  assert.equal(event.inputs.target, 'windows');
}
assert.equal(git(tools, 'rev-parse', 'HEAD'), env.EXPECTED_SHA);
assert.equal(env.GITHUB_SHA, event.inputs.expected_sha);
assert.equal(env.GITHUB_SHA, env.EXPECTED_SHA);
assert.equal(
  git(tools, 'rev-parse', 'HEAD:.github/workflows/desktop-native-beta.yaml'),
  '402e3c90e1d1e4e2b72a675b5a87117206d27f65'
);
assert.ok(['test', 'encrypted'].includes(event.inputs.mode));
// No Windows installer is approved to be kept, with or without the service.
if (win)
  assert.equal(event.inputs.mode, 'test', 'The Windows Beta is test only.');
assert.ok(['included', 'omitted'].includes(event.inputs.engine));
assert.equal(event.inputs.engine, env.BETA_ENGINE);
assert.equal(process.platform, platform);
assert.equal(process.arch, 'x64');
assert.equal(pins.bun, '1.4.4');
assert.ok(
  existsSync(join(stable, 'app-fixes.patch')) &&
    existsSync(join(stable, 'fixes.mjs')),
  'Stable inputs unavailable'
);

const work = mkdtempSync(join(realpathSync(env.RUNNER_TEMP), 'native-'));
const checkout = join(work, 'src');
const staged = join(work, 'copy');
const out = join(env.RUNNER_TEMP, 'verified');
assert.ok(!existsSync(out));
const app = join(staged, 'apps/desktop/app');
const included = env.BETA_ENGINE === 'included';
const encrypted = event.inputs.mode === 'encrypted';
const approved = json(join(tools, 'service-pins.json'))[serviceTarget];
if (included && encrypted) assert.match(approved, /^[a-f0-9]{64}$/u);
console.log(
  'Tools',
  env.GITHUB_SHA,
  'Source',
  source,
  'Target',
  serviceTarget,
  'Engine',
  env.BETA_ENGINE
);
run(tools, process.execPath, [
  '--test',
  'identity.test.mjs',
  'service.test.mjs',
  '../store/system-store.test.mjs',
  '../source.test.mjs',
]);
git(work, 'init', '-q', checkout);
git(checkout, 'config', 'core.autocrlf', 'false');
git(checkout, 'config', 'core.longpaths', 'true');
git(
  checkout,
  'remote',
  'add',
  'origin',
  'https://github.com/tutur3u/platform.git'
);
git(checkout, 'fetch', '--depth=1', '--filter=blob:none', 'origin', source);
git(
  checkout,
  'sparse-checkout',
  'set',
  '--no-cone',
  '/apps/desktop/app/',
  '/apps/lumen/app/',
  '/apps/*/src/app/**/page.*',
  '/apps/*/src/app/page.*',
  ...sharedInputs.filter((p) => p.startsWith('packages/')).map((p) => '/' + p)
);
git(checkout, 'checkout', '-q', '--detach', source);
if (win) assert.equal(git(checkout, 'rev-parse', 'HEAD'), source);
assertSource(checkout, source);
recordInputs(checkout);
assert.equal(
  git(checkout, 'rev-parse', 'HEAD:apps/lumen/app'),
  'baae0fc537192de29f7ccfdd4e2450be2eeaf9fe'
);
run(tools, process.execPath, ['prepare.mjs', checkout, staged, source]);
// Preparation is the Mac stage. The Beta overlay must be the only difference.
const curtain = 'src/main/lock/curtain.ts';
const original = readFileSync(join(checkout, 'apps/desktop/app', curtain));
assert.deepEqual(readFileSync(join(app, curtain)), original);
console.log('Mac window matches pinned source');
if (win) preparePages(gitProgram, staged);

function unpack(name, url, expected, destination) {
  const archive = join(work, name + '.zip');
  console.log(name, expected);
  run(work, win ? systemTool('curl.exe') : 'curl', [
    '-qfsSL',
    '--proto',
    '=https',
    '--proto-redir',
    '=https',
    '--max-time',
    '240',
    '-o',
    archive,
    url,
  ]);
  assert.equal(digest(archive), expected);
  mkdirSync(destination, { recursive: true });
  run(
    work,
    win ? systemTool('tar.exe') : 'unzip',
    win
      ? ['-xf', archive, '-C', destination]
      : ['-q', archive, '-d', destination]
  );
}
const runtime = 'bun-' + serviceTarget + '-baseline';
const compiler = win ? runtime : 'bun-linux-x64';
const bunName = win ? 'bun.exe' : 'bun';
const bun = join(work, compiler, bunName);
const base =
  'https://github.com/oven-sh/bun/releases/download/bun-v' + pins.bun + '/';
for (const name of new Set([compiler, runtime])) {
  unpack(
    name + '-' + pins.bun,
    base + name + '.zip',
    name === compiler && !win ? pins.compiler : pins.files[runtime].archive,
    work
  );
}
const runtimeFile = join(work, runtime, bunName);
assert.equal(digest(runtimeFile), pins.files[runtime].program);
assert.equal(
  execFileSync(bun, ['--version'], { encoding: 'utf8' }).trim(),
  pins.bun
);
if (win) env.BETA_BUN = bun;
env.PATH = join(work, compiler) + (win ? ';' : ':') + env.PATH;
env.BUN_INSTALL_CACHE_DIR = join(work, 'cache');
mkdirSync(env.BUN_INSTALL_CACHE_DIR);
const cached = join(env.BUN_INSTALL_CACHE_DIR, runtime + '-v' + pins.bun);
if (!win) copyFileSync(runtimeFile, cached);
let hash = 'none';
let receipt = null;
const serviceCommit = win ? windowsLumen.commit : source;
if (included) {
  const serviceRoot = win ? join(work, 'service') : checkout;
  const folder = join(serviceRoot, 'apps/lumen/app');
  if (win) {
    git(work, 'init', '-q', serviceRoot);
    git(serviceRoot, 'config', 'core.autocrlf', 'false');
    git(serviceRoot, 'config', 'core.longpaths', 'true');
    git(
      serviceRoot,
      'remote',
      'add',
      'origin',
      'https://github.com/tutur3u/platform.git'
    );
    git(
      serviceRoot,
      'fetch',
      '--depth=1',
      '--filter=blob:none',
      'origin',
      windowsLumen.source
    );
    git(serviceRoot, 'sparse-checkout', 'set', '--no-cone', '/apps/lumen/app/');
    git(serviceRoot, 'checkout', '-q', '--detach', windowsLumen.source);
    prepareLumen(gitProgram, serviceRoot);
    assert.equal(git(serviceRoot, 'rev-parse', 'HEAD'), serviceCommit);
    const tree = git(serviceRoot, 'rev-parse', 'HEAD:apps/lumen/app');
    assert.equal(tree, windowsLumen.tree);
    assert.equal(
      git(serviceRoot, 'status', '--porcelain', '--untracked-files=all'),
      ''
    );
    const runtimePath = 'src/desktop/windows-runtime.ts';
    const runtimeHash = digest(join(folder, runtimePath));
    assert.equal(runtimeHash, windowsLumen.runtimeSha256);
    console.log('Service source', serviceCommit, tree, runtimeHash);
    // Take the process lookup from its own entry point.
    const lookup = JSON.parse(
      execFileSync(
        bun,
        [
          '--no-env-file',
          '-e',
          `
      import { processLookup } from './src/desktop/windows-runtime.ts';
      const limits = [];
      let command;
      const lookup = processLookup((args, timeout) => {
        command = args.slice(1);
        limits.push(timeout);
        return { success:true, stdout:'' };
      });
      lookup(2147483647);
      lookup(2147483647);
      process.stdout.write(JSON.stringify({command, limits}));
    `,
        ],
        { cwd: folder, encoding: 'utf8', timeout: 30000 }
      )
    );
    assert.deepEqual(lookup.limits, [30000, 8000]);
    env.BETA_LOOKUP = join(work, 'lookup.json');
    writeFileSync(env.BETA_LOOKUP, JSON.stringify(lookup));
  }
  const version = json(join(folder, 'package.json')).version;
  assert.equal(version, serviceVersion);
  console.log(
    'Lumen',
    version,
    'runtime',
    digest(runtimeFile),
    'lock',
    digest(join(folder, 'bun.lock'))
  );
  serviceTests(folder, bun, work);
  if (win) checkStarts({ gitProgram, bun, root: serviceRoot, work });
  assert.equal(
    git(serviceRoot, 'status', '--porcelain', '--untracked-files=all'),
    ''
  );
  run(folder, bun, ['install', '--frozen-lockfile', '--ignore-scripts']);
  const name = 'lumen-' + serviceTarget + (win ? '.exe' : '');
  run(folder, bun, ['release/service.ts', name]);
  assert.equal(digest(win ? runtimeFile : cached), pins.files[runtime].program);
  const service = join(folder, 'dist/service', name);
  receipt = json(service + '.json');
  assert.equal(receipt.commit, serviceCommit);
  assert.equal(receipt.target, serviceTarget);
  assert.equal(receipt.contract.writeFormat, 23);
  hash = digest(service);
  assert.equal(receipt.sha256, hash);
  console.log('Service', serviceTarget, version, hash);
  // A first test only establishes the candidate checksum. It cannot be uploaded.
  requireIdentity(
    serviceTarget,
    version,
    hash,
    approved ?? (encrypted ? null : receipt.sha256)
  );
  const destination = join(app, 'engine', win ? 'lumen.exe' : 'lumen');
  copyFileSync(service, destination);
  if (!win) chmodSync(destination, 0o755);
}

const electron = json(join(app, 'package.json')).devDependencies.electron;
assert.equal(electron, '45.8.2');
const archive = 'electron-v' + electron + '-' + platform + '-x64';
env.BETA_ELECTRON_DIST = join(work, 'electron');
unpack(
  archive,
  'https://github.com/electron/electron/releases/download/v' +
    electron +
    '/' +
    archive +
    '.zip',
  win
    ? '995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3'
    : 'fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3',
  env.BETA_ELECTRON_DIST
);
for (const part of ['bun.lock', 'pages/bun.lock'])
  console.log(part, digest(join(app, part)));
if (win)
  run(tools, shell, ['-NoProfile', '-File', join(tools, 'helper.ps1'), app]);
run(tools, process.execPath, [
  'stage.mjs',
  app,
  platform,
  hash,
  included ? serviceVersion : 'none',
  source,
]);
const expectedWindow = original
  .toString('utf8')
  .replace(
    /^      titleBarStyle: 'hidden',$/mu,
    "      titleBarStyle: 'default',"
  );
assert.notEqual(expectedWindow, original.toString('utf8'));
assert.deepEqual(readFileSync(join(app, curtain)), Buffer.from(expectedWindow));
console.log(
  'Verified native window frame',
  platform,
  digest(join(app, curtain))
);
console.log(
  'Staged beta-start.ts SHA256',
  digest(join(app, 'src/main/beta-start.ts'))
);
const binary = win ? 'lumen.exe' : 'lumen';
const options = {
  expectedCommit: serviceCommit,
  app,
  target: serviceTarget,
  receipt,
  version: included ? serviceVersion : null,
  program: included ? join(app, 'engine', binary) : null,
};
writeEngineRecord(options);
run(tools, process.execPath, [join(stable, 'news.mjs'), staged]);
assertOff(staged);
assertSafeguards(staged);
assert.ok(
  readFileSync(join(app, 'src/main/lumen-start.ts'), 'utf8').includes(
    'keychain: false,'
  )
);
if (win)
  run(
    tools,
    shell,
    ['-NoProfile', '-File', join(tools, 'windows.ps1'), app, out, hash],
    35 * 60_000
  );
else
  run(
    tools,
    shell,
    [join(tools, '../linux/beta/build.sh'), app, out, hash],
    25 * 60_000
  );
const resources = join(
  app,
  'release',
  win ? 'win-unpacked' : 'linux-unpacked',
  'resources'
);
verifyEngineRecord({
  ...options,
  program: included ? join(resources, 'lumen', binary) : null,
  asar: join(resources, 'app.asar'),
});
const file = join(
  out,
  win ? 'Tuturuuu-windows-x64-setup.exe' : 'Tuturuuu-linux-x64.deb'
);
console.log('Verified file', digest(file));
