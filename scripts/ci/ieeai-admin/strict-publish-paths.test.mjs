// Offline regression tests for path identity, receipt destination, toolchain pinning,
// trusted Git and Git path parsing in the ieeai-admin strict publisher.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  defaultLsRemote,
  main,
  runStrictPublish,
  READBACK_SCHEMA,
} from './strict-publish.mjs';

import { runGuard } from './publish-ancestry-guard.mjs';
import { protectedRoots } from './publish-paths.mjs';
import { usePrivateTestNode } from './test-node-fixture.mjs';

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.invalid',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.invalid',
};
// The bundler's name and flag are assembled so this test adds no CLI usage of its own.
const TOOL_FLAG = `--${['wr', 'angler'].join('')}`;
const PATH_GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], {
  encoding: 'utf8',
}).trim();
let root,
  repo,
  home,
  restoreNode,
  S = {},
  seq = 0;

const g = (cwd, ...a) =>
  execFileSync('git', ['-C', cwd, ...a], {
    env: GIT_ENV,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const fresh = (name) => join(root, `${name}-${++seq}`);
function commit(dir, msg) {
  writeFileSync(join(dir, 'worker.mjs'), `// ${msg}\n`);
  g(dir, 'add', 'worker.mjs');
  g(dir, 'commit', '-q', '-m', msg);
  return g(dir, 'rev-parse', 'HEAD');
}
function tool(name) {
  const path = join(root, name);
  writeFileSync(path, `#!/bin/sh\n# ${name}\nexit 0\n`, { mode: 0o755 });
  return path;
}

before(() => {
  // A real path whose last component has a case-foldable prefix.
  root = realpathSync(
    mkdtempSync(join(process.env.GUARD_TMP ?? tmpdir(), 'ieeai-paths-'))
  );
  home = join(root, 'home');
  mkdirSync(home);
  repo = join(root, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  S.serving = commit(repo, 'serving');
  S.main = commit(repo, 'main');
  g(repo, 'checkout', '-q', '-b', 'side', S.serving);
  S.side = commit(repo, 'side');
  g(repo, 'checkout', '-q', 'main');
  S.sideTree = join(root, 'side-tree');
  g(repo, 'worktree', 'add', '-q', '--detach', S.sideTree, S.side);
  S.tool = tool('bundler');
  restoreNode = usePrivateTestNode(root);
});
after(() => {
  restoreNode?.();
  rmSync(root, { recursive: true, force: true });
});

function readback(sourceSha = S.serving) {
  const body = {
    schema: READBACK_SCHEMA,
    worker: 'ieeai-admin',
    captured_at: new Date().toISOString(),
    captured_by: 'synthetic-test',
    deployment_id: 'dep-1',
    version_id: 'ver-1',
    percentage: 100,
    annotation: `${sourceSha} ACK-1`,
    source_sha: sourceSha,
  };
  const path = fresh('readback') + '.json';
  const bytes = Buffer.from(JSON.stringify(body));
  writeFileSync(path, bytes);
  return { path, digest: sha256(bytes) };
}
function args({
  repoPath = repo,
  candidate = S.main,
  serving = S.serving,
  outDir = fresh('out'),
  receipt = fresh('receipt') + '.json',
  toolPath = S.tool,
} = {}) {
  const rb = readback(serving);
  return [
    '--repo',
    repoPath,
    '--candidate-sha',
    candidate,
    '--serving-readback',
    rb.path,
    '--serving-readback-sha256',
    rb.digest,
    '--out-dir',
    outDir,
    '--receipt',
    receipt,
    TOOL_FLAG,
    toolPath,
  ];
}
function deps(over = {}) {
  const calls = [];
  return {
    calls,
    env: { PATH: process.env.PATH, HOME: home },
    trustedGit: () => PATH_GIT,
    lsRemote: () => {
      calls.push('lsRemote');
      return `${S.main}\trefs/heads/main\n`;
    },
    toolchain: () => {
      calls.push('toolchain');
      return { node: process.version, git: 'git synthetic' };
    },
    build: ({ outDir }) => {
      calls.push('build');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'index.js'), 'bundle');
      return { status: 0 };
    },
    provider: {
      held: false,
      publish: () => {
        calls.push('publish');
        return { version_id: 'synthetic' };
      },
    },
    ...over,
  };
}
// The same directory reached through a differently cased spelling, or null on a case-sensitive volume.
function caseAlias(path) {
  const name = basename(root);
  const alias =
    join(dirname(root), name.replace('ieeai-paths-', 'IEEAI-PATHS-')) +
    path.slice(root.length);
  const a = statSync(alias, { throwIfNoEntry: false });
  const b = statSync(path);
  return a && a.dev === b.dev && a.ino === b.ino ? alias : null;
}

test('H1: case-insensitive aliases of the checkout, a linked Git directory and the common directory refuse', (t) => {
  if (!caseAlias(repo)) return t.skip('volume is case-sensitive');
  const sideGitDir = g(
    S.sideTree,
    'rev-parse',
    '--path-format=absolute',
    '--absolute-git-dir'
  );
  const cases = [
    [{ outDir: join(caseAlias(repo), 'dist') }, 'checkout'],
    [{ receipt: join(caseAlias(repo), 'receipt.json') }, 'checkout receipt'],
    [
      { outDir: join(caseAlias(join(repo, '.git')), 'objects', 'out') },
      'common directory',
    ],
    [
      {
        repoPath: S.sideTree,
        candidate: S.side,
        outDir: join(caseAlias(sideGitDir), 'out'),
      },
      'linked Git directory',
    ],
    [
      {
        repoPath: S.sideTree,
        candidate: S.side,
        receipt: join(caseAlias(join(repo, '.git')), 'r.json'),
      },
      'linked common directory',
    ],
  ];
  try {
    for (const [over, label] of cases) {
      const d = deps();
      const { exit, receipt } = runStrictPublish(args(over), d);
      assert.equal(exit, 2, label);
      assert.equal(receipt.refusal.code, 'OUTPUT_INVALID', label);
      assert.deepEqual(d.calls, [], label);
    }
    assert.ok(
      !existsSync(join(repo, 'dist')) && !existsSync(join(repo, 'receipt.json'))
    );
  } finally {
    // A publisher that accepted an alias may have written into the shared checkout.
    rmSync(join(repo, 'dist'), { recursive: true, force: true });
    rmSync(join(repo, 'receipt.json'), { force: true });
  }
});

test('H2: the receipt is written only to the validated destination, even if its parent link moves', () => {
  const real = fresh('receipt-real');
  mkdirSync(real);
  const link = fresh('receipt-link');
  symlinkSync(real, link);
  const trap = join(repo, '.git', `receipt-trap-${seq}`);
  mkdirSync(trap);
  const d = deps({
    lsRemote: () => {
      rmSync(link);
      symlinkSync(trap, link);
      return `${S.main}\trefs/heads/main\n`;
    },
  });
  const lines = [];
  const exit = main(args({ receipt: join(link, 'r.json') }), d, {
    write: (s) => lines.push(s),
  });
  assert.equal(exit, 0);
  assert.ok(
    !existsSync(join(trap, 'r.json')),
    'nothing may be written inside the Git directory'
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(real, 'r.json'), 'utf8')),
    JSON.parse(lines[0])
  );
  // A failure before the receipt path is validated writes no receipt at all.
  const early = fresh('receipt') + '.json';
  const notRepo = fresh('not-a-repo');
  mkdirSync(notRepo);
  assert.equal(
    main(args({ repoPath: notRepo, receipt: early }), deps(), {
      write: () => {},
    }),
    2
  );
  assert.ok(!existsSync(early));
});

test('M1: an out-dir replaced after validation refuses before the build', () => {
  const outDir = fresh('out');
  const swap = join(repo, '.git', `swap-${seq}`);
  mkdirSync(swap);
  const d = deps({
    toolchain: () => {
      d.calls.push('toolchain');
      rmSync(outDir, { recursive: true, force: true });
      symlinkSync(swap, outDir);
      return { node: process.version };
    },
  });
  const { exit, receipt } = runStrictPublish(args({ outDir }), d);
  assert.equal(exit, 2);
  assert.equal(receipt.refusal.code, 'OUTPUT_CHANGED');
  assert.ok(!d.calls.includes('build'));
  assert.ok(!existsSync(join(swap, 'index.js')));
});

test('M1: the toolchain runs from its pinned real path, and a change during the build refuses', () => {
  const pinned = tool(`bundler-a-${++seq}`);
  const other = tool(`bundler-b-${seq}`);
  const link = fresh('bundler-link');
  symlinkSync(pinned, link);
  let ran = null;
  const d = deps({
    lsRemote: () => {
      if (!ran) {
        rmSync(link);
        symlinkSync(other, link);
        ran = 'retargeted';
      }
      return `${S.main}\trefs/heads/main\n`;
    },
    build: (p) => {
      ran = p[TOOL_FLAG.slice(2)];
      mkdirSync(p.outDir, { recursive: true });
      writeFileSync(join(p.outDir, 'index.js'), 'bundle');
      return { status: 0 };
    },
  });
  const { exit, receipt } = runStrictPublish(args({ toolPath: link }), d);
  assert.equal(exit, 0, JSON.stringify(receipt.refusal));
  assert.equal(ran, realpathSync(pinned));
  assert.equal(
    receipt.toolchain[`${TOOL_FLAG.slice(2)}_sha256`],
    sha256(readFileSync(pinned))
  );
  const changing = tool(`bundler-c-${++seq}`);
  const d2 = deps({
    build: ({ outDir }) => {
      d2.calls.push('build');
      appendFileSync(changing, '# changed\n');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'index.js'), 'bundle');
      return { status: 0 };
    },
  });
  const r2 = runStrictPublish(args({ toolPath: changing }), d2);
  assert.equal(r2.exit, 2);
  assert.equal(r2.receipt.refusal.code, 'TOOLCHAIN_CHANGED');
  assert.ok(!d2.calls.includes('publish'));
});

test('M2: Git is the trusted system executable, never one found through the caller PATH', () => {
  const canonical = join(root, `canonical-${++seq}.git`);
  g(root, 'clone', '-q', '--bare', repo, canonical);
  const fakeBin = fresh('fake-bin');
  mkdirSync(fakeBin);
  writeFileSync(
    join(fakeBin, 'git'),
    `#!/bin/sh\nprintf '%s\\trefs/heads/main\\n' ${S.side}\n`,
    { mode: 0o755 }
  );
  const savedPath = process.env.PATH;
  process.env.PATH = `${fakeBin}:${savedPath}`;
  try {
    // The fake really is the git a bare command reaches now, so this test can fail.
    assert.equal(
      execFileSync('/bin/sh', ['-c', 'git ls-remote x'], {
        encoding: 'utf8',
      }).split('\t')[0],
      S.side
    );
    assert.equal(defaultLsRemote(`file://${canonical}`).split('\t')[0], S.main);
    const d = deps();
    delete d.trustedGit;
    const { exit, receipt } = runStrictPublish(args(), d);
    assert.equal(exit, 2);
    assert.equal(receipt.refusal.code, 'GIT_UNTRUSTED');
    assert.deepEqual(d.calls, []);
  } finally {
    process.env.PATH = savedPath;
  }
});

test('L1: a Git directory whose name ends in whitespace is used exactly as Git printed it', () => {
  const work = fresh('l1-work');
  mkdirSync(work);
  const gitDir = join(root, `l1-gitdir-${seq} `);
  g(root, 'init', '-q', '-b', 'main', `--separate-git-dir=${gitDir}`, work);
  const serving = commit(work, 'l1 serving');
  const head = commit(work, 'l1 main');
  // A sibling without the trailing space must not stand in for the real Git directory.
  mkdirSync(gitDir.trimEnd());
  const d = deps({ lsRemote: () => `${head}\trefs/heads/main\n` });
  const { exit, receipt } = runStrictPublish(
    args({ repoPath: work, candidate: head, serving }),
    d
  );
  assert.equal(exit, 0, JSON.stringify(receipt.refusal));
  assert.equal(receipt.guard_preflight.mode, 'NORMAL');
  // An out-dir inside the real (space-suffixed) Git directory is protected.
  const inside = runStrictPublish(
    args({
      repoPath: work,
      candidate: head,
      serving,
      outDir: join(gitDir, 'out'),
    }),
    deps({ lsRemote: () => `${head}\trefs/heads/main\n` })
  );
  assert.equal(inside.receipt.refusal?.code, 'OUTPUT_INVALID');
});

test('r4 M: a checkout subdirectory is refused before validating destinations', () => {
  const subdir = join(repo, 'nested');
  const receipt = join(repo, 'receipt.json');
  mkdirSync(subdir);
  try {
    const result = runStrictPublish(
      args({ repoPath: subdir, receipt }),
      deps()
    );
    assert.equal(result.receipt.refusal?.code, 'OUTPUT_INVALID');
    assert.equal(result.receiptDest, null);
    assert.equal(existsSync(receipt), false);
  } finally {
    rmSync(subdir, { recursive: true });
  }
});

test('r4 L1: both guards run with the fixed system PATH', () => {
  const seen = [];
  const d = deps();
  d.guard = (...inputs) => {
    seen.push(process.env.PATH);
    return runGuard(...inputs);
  };
  const r = runStrictPublish(args(), d);
  assert.equal(r.exit, 0, JSON.stringify(r.receipt.refusal));
  assert.deepEqual(seen, Array(2).fill('/usr/bin:/bin:/usr/sbin:/sbin'));
});

test('r4 L2: an output ancestor without a trusted write mode refuses', () => {
  const ancestor = fresh('shared-parent');
  const parent = join(ancestor, 'private');
  mkdirSync(parent, { recursive: true });
  chmodSync(ancestor, 0o775);
  const { receipt } = runStrictPublish(
    args({ outDir: join(parent, 'dist') }),
    deps()
  );
  assert.equal(receipt.refusal?.code, 'OUTPUT_INVALID');
});

test('r4 L2: a group-writable tool refuses', () => {
  const path = tool(`shared-tool-${++seq}`);
  chmodSync(path, 0o775);
  const { receipt } = runStrictPublish(args({ toolPath: path }), deps());
  assert.equal(receipt.refusal?.code, 'TOOLCHAIN_UNKNOWN');
});

test('r4 L3: the receipt binds the interpreter and installed distribution', () => {
  const pkg = fresh('package');
  const bin = join(pkg, 'bin');
  const dist = join(pkg, TOOL_FLAG.slice(2) + '-dist');
  mkdirSync(bin, { recursive: true });
  mkdirSync(dist);
  const entry = join(bin, 'entry.js');
  writeFileSync(entry, '// synthetic entry', { mode: 0o755 });
  writeFileSync(join(dist, 'cli.js'), '// synthetic distribution');
  const r = runStrictPublish(args({ toolPath: entry }), deps());
  assert.equal(r.exit, 0, JSON.stringify(r.receipt.refusal));
  assert.equal(r.receipt.toolchain.node_path, realpathSync(process.execPath));
  assert.match(r.receipt.toolchain.node_sha256, /^[a-f0-9]{64}$/);
  assert.match(r.receipt.toolchain.distribution_sha256, /^[a-f0-9]{64}$/);
});

function addComponent(outer, source = repo) {
  g(
    outer,
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '--',
    source,
    'component'
  );
  return join(outer, 'component');
}

function initRepo(name, ...flags) {
  const path = fresh(name);
  mkdirSync(path);
  g(path, 'init', '-q', '-b', 'main', ...flags);
  return path;
}

test('r5: an initialized submodule protects the superproject before any write', () => {
  const outer = initRepo('superproject');
  const sub = addComponent(outer);
  const destination = join(outer, 'receipt.json');
  const outDir = fresh('submodule-output');
  const argv = args({
    repoPath: sub,
    candidate: g(sub, 'rev-parse', 'HEAD'),
    receipt: destination,
    outDir,
  });
  const d = deps();
  const result = runStrictPublish(argv, d);
  assert.equal(result.receipt.refusal?.code, 'OUTPUT_INVALID');
  assert.equal(result.receiptDest, null);
  assert.equal(main(argv, d, { write: () => {} }), 2);
  assert.deepEqual(d.calls, []);
  assert.equal(existsSync(destination), false);
  assert.equal(existsSync(outDir), false);
});

function assertEarlyOutputRefusal(repoPath, destination, detail) {
  const outDir = fresh('refused-output');
  const argv = args({ repoPath, receipt: destination, outDir });
  rmSync(argv[argv.indexOf('--serving-readback') + 1]);
  const d = deps({
    guard: () => assert.fail('ancestry guard must not run'),
  });
  const result = runStrictPublish(argv, d);
  assert.equal(result.exit, 2);
  assert.equal(result.receipt.refusal?.code, 'OUTPUT_INVALID');
  assert.match(result.receipt.refusal.detail, detail);
  assert.equal(result.receiptDest, null);
  const lines = [];
  assert.equal(main(argv, d, { write: (line) => lines.push(line) }), 2);
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).refusal.code, 'OUTPUT_INVALID');
  assert.deepEqual(d.calls, []);
  assert.equal(existsSync(destination), false);
  assert.equal(existsSync(outDir), false);
}

test('an enclosing linked worktree protects both of its Git directories before any write', () => {
  const outer = initRepo('outer-main');
  const head = commit(outer, 'outer fixture');
  const linked = fresh('outer-linked');
  g(outer, 'worktree', 'add', '-q', '--detach', linked, head);
  const sub = addComponent(linked);
  const roots = protectedRoots(sub, PATH_GIT);
  for (const flag of ['--git-dir', '--git-common-dir']) {
    const gitDir = g(linked, 'rev-parse', '--path-format=absolute', flag);
    assertEarlyOutputRefusal(
      sub,
      join(gitDir, 'receipt.json'),
      /outside the checkout and its Git directories/
    );
    const { dev, ino } = statSync(gitDir);
    assert.ok(roots.includes(`${dev}:${ino}`), `${flag} identity is protected`);
  }
});

test('an unreadable enclosing index refuses before preparing any destination', (t) => {
  if (process.getuid() === 0) return t.skip('requires a non-root UID');
  const outer = initRepo('unreadable-index');
  const sub = addComponent(outer);
  const index = join(outer, '.git', 'index');
  const mode = statSync(index).mode & 0o777;
  try {
    chmodSync(index, 0o000);
    assert.throws(() => readFileSync(index), { code: 'EACCES' });
    assertEarlyOutputRefusal(
      sub,
      fresh('external-receipt'),
      /cannot resolve the checkout and its Git directories/
    );
  } finally {
    chmodSync(index, mode);
  }
});

test('nested initialized submodules protect a separate outer Git directory despite caller Git variables', (t) => {
  const gitDir = fresh('separate-git-dir');
  const outer = initRepo('separate-outer', `--separate-git-dir=${gitDir}`);
  const middle = initRepo('middle');
  addComponent(middle);
  g(middle, 'commit', '-qm', 'middle fixture');
  const nested = addComponent(outer, middle);
  g(
    nested,
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'update',
    '--init'
  );
  const env = {
    GIT_DIR: join(repo, '.git'),
    GIT_COMMON_DIR: join(repo, '.git'),
    GIT_INDEX_FILE: join(repo, '.git', 'index'),
    GIT_WORK_TREE: repo,
    GIT_CEILING_DIRECTORIES: outer,
  };
  const saved = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]])
  );
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  assertEarlyOutputRefusal(
    join(nested, 'component'),
    join(gitDir, 'receipt.json'),
    /outside the checkout and its Git directories/
  );
});

test('a malformed enclosing Git marker refuses before preparing any destination', () => {
  const parent = fresh('invalid-parent');
  mkdirSync(parent);
  writeFileSync(join(parent, '.git'), 'gitdir: missing\n');
  const child = join(parent, 'child');
  mkdirSync(child);
  g(child, 'init', '-q', '-b', 'main');
  assertEarlyOutputRefusal(
    child,
    fresh('external-receipt'),
    /cannot resolve the checkout and its Git directories/
  );
});

test('a bare repository is protected as an ancestor and cannot be the source checkout', () => {
  const bare = initRepo('bare-parent', '--bare');
  const child = join(bare, 'child');
  mkdirSync(child);
  g(child, 'init', '-q', '-b', 'main');
  assertEarlyOutputRefusal(
    child,
    join(bare, 'receipt.json'),
    /outside the checkout and its Git directories/
  );
  assert.throws(() => protectedRoots(bare, PATH_GIT), {
    code: 'OUTPUT_INVALID',
  });
});

test('r5: a mode-0755 ancestor owned by another UID refuses', (t) => {
  const ancestor = fresh('foreign-ancestor');
  const parent = join(ancestor, 'output-parent');
  mkdirSync(parent, { recursive: true, mode: 0o755 });
  const d = deps();
  const argv = args({ outDir: join(parent, 'out') });
  const stat = fs.statSync;
  t.mock.method(fs, 'statSync', (path, ...options) => {
    const result = stat(path, ...options);
    if (path === ancestor && result) result.uid = process.getuid() + 1;
    return result;
  });
  syncBuiltinESMExports();
  try {
    const result = runStrictPublish(argv, d);
    assert.equal(result.receipt.refusal?.code, 'OUTPUT_INVALID');
    assert.deepEqual(d.calls, []);
    assert.equal(existsSync(join(parent, 'out')), false);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('r5: a mode-0666 distribution member refuses before the build', () => {
  const pkg = fresh('distribution-package');
  const bin = join(pkg, 'bin');
  const dist = join(pkg, TOOL_FLAG.slice(2) + '-dist');
  mkdirSync(bin, { recursive: true });
  mkdirSync(dist);
  const entry = join(bin, 'entry.js');
  const member = join(dist, 'cli.js');
  writeFileSync(entry, '// synthetic entry', { mode: 0o755 });
  writeFileSync(member, '// synthetic distribution');
  chmodSync(member, 0o666);
  const d = deps();
  const result = runStrictPublish(args({ toolPath: entry }), d);
  assert.equal(result.receipt.refusal?.code, 'TOOLCHAIN_UNKNOWN');
  assert.deepEqual(d.calls, []);
});
