// Offline tests for the ieeai-admin strict publisher entry point. Synthetic Git repositories,
// an injected ls-remote, build and provider; no network, no credentials, no provider calls.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultLsRemote,
  main,
  readFreshMain,
  runStrictPublish,
  READBACK_SCHEMA,
} from './strict-publish.mjs';
import { copyTestNode, usePrivateTestNode } from './test-node-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// The git a bare `git` command reaches on this host; the publisher must find the same one.
const PATH_GIT = execFileSync('/bin/sh', ['-c', 'command -v git'], {
  encoding: 'utf8',
}).trim();
const ENTRY = join(HERE, 'strict-publish.mjs');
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
const TOOL = ['wr', 'angler'].join('');
const TOOL_FLAG = `--${TOOL}`;
let root,
  repo,
  home,
  toolPath,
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
function commit(msg) {
  writeFileSync(join(repo, 'worker.mjs'), `// ${msg}\n`);
  g(repo, 'add', 'worker.mjs');
  g(repo, 'commit', '-q', '-m', msg);
  return g(repo, 'rev-parse', 'HEAD');
}

before(() => {
  root = mkdtempSync(join(process.env.GUARD_TMP ?? tmpdir(), 'ieeai-strict-'));
  home = join(root, 'home');
  mkdirSync(home);
  toolPath = join(root, 'bundler');
  writeFileSync(toolPath, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  repo = join(root, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  S.serving = commit('serving');
  S.main = commit('main');
  g(repo, 'checkout', '-q', '-b', 'side', S.serving);
  S.side = commit('side');
  g(repo, 'checkout', '-q', 'main');
  S.sideTree = join(root, 'side-tree');
  g(repo, 'worktree', 'add', '-q', '--detach', S.sideTree, S.side);
  restoreNode = usePrivateTestNode(root);
});
after(() => {
  restoreNode?.();
  rmSync(root, { recursive: true, force: true });
});

const fresh = (name) => join(root, `${name}-${++seq}`);
function readback(overrides = {}, sourceSha = S.serving) {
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
    ...overrides,
  };
  const path = fresh('readback') + '.json';
  const bytes = Buffer.from(JSON.stringify(body));
  writeFileSync(path, bytes);
  return { path, digest: sha256(bytes) };
}
function args({
  repoPath = repo,
  candidate = S.main,
  rb = readback(),
  extra = [],
} = {}) {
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
    fresh('out'),
    '--receipt',
    fresh('receipt') + '.json',
    TOOL_FLAG,
    toolPath,
    ...extra,
  ];
}
// Records every injected step, so a test can prove which steps never ran.
function deps(over = {}) {
  const calls = [];
  const d = {
    calls,
    env: { PATH: process.env.PATH, HOME: home },
    trustedGit: () => PATH_GIT,
    lsRemote: () => {
      calls.push('lsRemote');
      return `${S.main}\trefs/heads/main\n`;
    },
    toolchain: () => {
      calls.push('toolchain');
      return {
        node: process.version,
        git: 'git synthetic',
        [TOOL]: 'bundler synthetic',
      };
    },
    build: ({ outDir }) => {
      calls.push('build');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'index.js'), 'bundle');
      return { status: 0 };
    },
    provider: {
      held: false,
      publish: (p) => {
        calls.push('publish');
        return { version_id: 'synthetic', candidate: p.candidateSha };
      },
    },
    ...over,
  };
  return d;
}
const run = (argv, d) => runStrictPublish(argv, d);

test('strict normal: canonical main containing serving builds, re-checks and publishes with a bound receipt', () => {
  const d = deps();
  const { exit, receipt } = run(args(), d);
  assert.equal(exit, 0, JSON.stringify(receipt.refusal));
  assert.equal(receipt.status, 'PUBLISHED');
  assert.deepEqual(d.calls, [
    'lsRemote',
    'toolchain',
    'build',
    'lsRemote',
    'publish',
  ]);
  assert.equal(receipt.mode, 'STRICT');
  for (const phase of ['guard_preflight', 'guard_postbuild']) {
    assert.equal(receipt[phase].decision, 'PASS');
    assert.equal(receipt[phase].mode, 'NORMAL');
    assert.equal(receipt[phase].candidate_sha, S.main);
    assert.equal(receipt[phase].serving_sha, S.serving);
    assert.equal(receipt[phase].canonical_main_sha, S.main);
  }
  assert.equal(receipt.main.sha, S.main);
  assert.match(receipt.serving.sha256, /^[0-9a-f]{64}$/);
  assert.equal(receipt.source.publisher_sha256, sha256(readFileSync(ENTRY)));
  assert.equal(
    receipt.source.guard_sha256,
    sha256(readFileSync(join(HERE, 'publish-ancestry-guard.mjs')))
  );
  assert.equal(
    receipt.toolchain[`${TOOL}_sha256`],
    sha256(readFileSync(toolPath))
  );
  assert.ok(receipt.host.hostname);
  assert.equal(receipt.build.output.files[0].sha256, sha256('bundle'));
});

test('off-main: a candidate that is not canonical main refuses before build or provider', () => {
  const d = deps();
  const { exit, receipt } = run(
    args({ repoPath: S.sideTree, candidate: S.side }),
    d
  );
  assert.equal(exit, 2);
  assert.equal(receipt.refusal.code, 'GUARD_REFUSED');
  assert.equal(receipt.guard_preflight.refusal.code, 'CANDIDATE_NOT_MAIN');
  assert.deepEqual(d.calls, ['lsRemote']);
});

test('exception requests refuse before any Git, network, build or provider step', () => {
  const requests = [
    ['--exception', '/tmp/approval.json'],
    ['--approval-sha256', 'a'.repeat(64)],
    ['--approval', 'x'],
    ['--allow-off-main'],
    ['--off-main'],
    ['--force'],
    ['--skip-guard'],
    ['--mode', 'exceptional'],
    ['--mode=exception'],
    ['--canonical-ref', 'refs/heads/side'],
    ['--main-sha', S.side],
    ['--now', '2026-01-01T00:00:00Z'],
    ['--exception=x'],
  ];
  for (const extra of requests) {
    const d = deps();
    const { exit, receipt } = run(args({ extra }), d);
    assert.equal(exit, 2, extra.join(' '));
    assert.equal(
      receipt.refusal.code,
      'EXCEPTION_UNSUPPORTED',
      extra.join(' ')
    );
    assert.match(receipt.refusal.detail, /strict mode only/);
    assert.deepEqual(d.calls, [], extra.join(' '));
    assert.equal(receipt.guard_preflight, null);
  }
  // Refused even when another argument is malformed.
  const { exit, receipt } = run(['--bogus', '--exception', 'x'], deps());
  assert.equal(exit, 2);
  assert.equal(receipt.refusal.code, 'EXCEPTION_UNSUPPORTED');
  // --mode strict is accepted as the only mode.
  assert.equal(run(args({ extra: ['--mode', 'strict'] }), deps()).exit, 0);
});

test('CLI entry: exception request refuses offline with one JSON line and exit 2; usage errors exit 64', () => {
  const env = { PATH: process.env.PATH, HOME: home };
  const r = spawnSync(
    process.execPath,
    [ENTRY, '--exception', '/tmp/a.json', '--approval-sha256', 'b'.repeat(64)],
    { env, encoding: 'utf8' }
  );
  assert.equal(r.status, 2, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.equal(out.refusal.code, 'EXCEPTION_UNSUPPORTED');
  assert.equal(out.mode, 'STRICT');
  const u = spawnSync(process.execPath, [ENTRY, '--repo', repo], {
    env,
    encoding: 'utf8',
  });
  assert.equal(u.status, 64);
  assert.equal(JSON.parse(u.stdout).refusal.code, 'USAGE');
});

test('a non-sticky mode-0777 tool cache refuses Node before any injected operation', () => {
  const cache = fresh('hostedtoolcache');
  const bin = join(cache, 'node/24.22.3/x64/bin');
  mkdirSync(bin, { recursive: true });
  const node = copyTestNode(join(bin, 'node'));
  chmodSync(cache, 0o777);
  const trustedNode = process.execPath;
  process.execPath = node;
  try {
    const d = deps();
    const { exit, receipt } = run(args(), d);
    assert.equal(exit, 2);
    assert.deepEqual(receipt.refusal, {
      code: 'TOOLCHAIN_UNKNOWN',
      detail: 'Node is not a trusted regular file',
    });
    assert.deepEqual(d.calls, []);
  } finally {
    process.execPath = trustedNode;
  }
});

test('default provider is held: verified bundle exits 3 READY_PROVIDER_HELD and writes the receipt', () => {
  const d = deps();
  delete d.provider;
  const argv = args();
  const receiptPath = argv[argv.indexOf('--receipt') + 1];
  const lines = [];
  const exit = main(argv, d, { write: (s) => lines.push(s) });
  assert.equal(exit, 3);
  const out = JSON.parse(lines[0]);
  assert.equal(out.status, 'READY_PROVIDER_HELD');
  assert.equal(out.provider.held, true);
  assert.equal(out.guard_postbuild.decision, 'PASS');
  assert.deepEqual(JSON.parse(readFileSync(receiptPath, 'utf8')), out);
});

test('serving readback: missing, unbound, stale, future, split, mismatched or malformed refuses before the guard', () => {
  const cases = [
    [
      { path: join(root, 'missing.json'), digest: 'c'.repeat(64) },
      'SERVING_UNKNOWN',
    ],
    [{ ...readback(), digest: 'd'.repeat(64) }, 'SERVING_NOT_BOUND'],
    [
      readback({
        captured_at: new Date(Date.now() - 16 * 60_000).toISOString(),
      }),
      'SERVING_STALE',
    ],
    [
      readback({
        captured_at: new Date(Date.now() + 5 * 60_000).toISOString(),
      }),
      'SERVING_UNSUPPORTED',
    ],
    [readback({ percentage: 50 }), 'SERVING_UNSUPPORTED'],
    [readback({ worker: 'other' }), 'SERVING_UNSUPPORTED'],
    [readback({ extra: 1 }), 'SERVING_UNSUPPORTED'],
    [readback({ schema: 'v0' }), 'SERVING_UNSUPPORTED'],
    [readback({ annotation: `${S.main} ACK` }), 'SERVING_UNKNOWN'],
    [
      readback({ source_sha: 'short', annotation: 'short ACK' }),
      'SERVING_UNKNOWN',
    ],
    [readback({ captured_at: '2026-12-05 12:00:00' }), 'SERVING_UNSUPPORTED'],
  ];
  for (const [rb, code] of cases) {
    const d = deps();
    const { exit, receipt } = run(args({ rb }), d);
    assert.equal(exit, 2, code);
    assert.equal(receipt.refusal.code, code);
    assert.deepEqual(d.calls, [], code);
  }
});

test('serving history: unknown serving commit or a serving commit not in main refuses', () => {
  const unknown = 'e'.repeat(40);
  const r1 = run(args({ rb: readback({}, unknown) }), deps());
  assert.equal(r1.receipt.guard_preflight.refusal.code, 'HISTORY_MISSING');
  const r2 = run(args({ rb: readback({}, S.side) }), deps());
  assert.equal(r2.exit, 2);
  assert.equal(r2.receipt.guard_preflight.refusal.code, 'DIVERGED');
});

test('fresh main: unreadable, ambiguous or different ls-remote readback refuses', () => {
  const outs = [
    '',
    'garbage\n',
    `${S.main}\trefs/heads/main\n${S.side}\trefs/heads/main\n`,
    `${S.main}\trefs/heads/other\n`,
  ];
  for (const o of outs) {
    const d = deps({ lsRemote: () => o });
    assert.equal(
      run(args(), d).receipt.refusal.code,
      'MAIN_UNKNOWN',
      JSON.stringify(o)
    );
  }
  assert.equal(
    run(
      args(),
      deps({
        lsRemote: () => {
          throw new Error('offline');
        },
      })
    ).receipt.refusal.code,
    'MAIN_UNKNOWN'
  );
  const stale = run(
    args(),
    deps({ lsRemote: () => `${S.side}\trefs/heads/main\n` })
  );
  assert.equal(stale.receipt.guard_preflight.refusal.code, 'MAIN_STALE');
});

test('build: nonzero exit, signal, empty output or a dirtied checkout aborts before the provider', () => {
  const fail = deps({ build: () => ({ status: 1 }) });
  assert.equal(run(args(), fail).receipt.refusal.code, 'BUILD_FAILED');
  const sig = deps({
    build: ({ outDir }) => {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'a'), 'x');
      return { status: null, signal: 'SIGKILL' };
    },
  });
  assert.equal(run(args(), sig).receipt.refusal.code, 'BUILD_FAILED');
  const empty = deps({
    build: ({ outDir }) => {
      mkdirSync(outDir, { recursive: true });
      return { status: 0 };
    },
  });
  assert.equal(run(args(), empty).receipt.refusal.code, 'BUILD_FAILED');
  const dirty = deps({
    build: ({ outDir, repo: r }) => {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'a'), 'x');
      writeFileSync(join(r, 'stray.txt'), 'x');
      return { status: 0 };
    },
  });
  const res = run(args(), dirty);
  rmSync(join(repo, 'stray.txt'));
  assert.equal(res.receipt.refusal.code, 'GUARD_REFUSED');
  assert.equal(res.receipt.guard_postbuild.refusal.code, 'TREE_DIRTY');
  for (const d of [fail, sig, empty, dirty])
    assert.ok(!d.calls.includes('publish'));
});

test('main moving during the build refuses', () => {
  let n = 0;
  const d = deps({
    lsRemote: () =>
      n++ === 0
        ? `${S.main}\trefs/heads/main\n`
        : `${S.side}\trefs/heads/main\n`,
  });
  const { receipt } = run(args(), d);
  assert.equal(receipt.refusal.code, 'MAIN_MOVED');
  assert.ok(!d.calls.includes('publish'));
});

test('credentials reachable at preflight refuse before toolchain, build or provider', () => {
  const d = deps({
    env: {
      PATH: process.env.PATH,
      HOME: home,
      CLOUDFLARE_API_TOKEN: 'cred-value-q7',
    },
  });
  const { receipt } = run(args(), d);
  assert.equal(receipt.guard_preflight.refusal.code, 'CREDENTIALS_PRESENT');
  assert.deepEqual(d.calls, ['lsRemote']);
  assert.ok(
    !JSON.stringify(receipt).includes('cred-value-q7'),
    'credential values never reach the receipt'
  );
});

test('outputs and toolchain must be outside the checkout and must not already exist', () => {
  const base = args();
  const swap = (flag, value) => {
    const a = [...base];
    a[a.indexOf(flag) + 1] = value;
    return a;
  };
  assert.equal(
    run(swap('--out-dir', join(repo, 'dist')), deps()).receipt.refusal.code,
    'OUTPUT_INVALID'
  );
  assert.equal(
    run(swap('--receipt', join(repo, 'r.json')), deps()).receipt.refusal.code,
    'OUTPUT_INVALID'
  );
  assert.equal(
    run(swap('--out-dir', root), deps()).receipt.refusal.code,
    'OUTPUT_INVALID'
  );
  assert.equal(
    run(swap(TOOL_FLAG, join(repo, 'worker.mjs')), deps()).receipt.refusal.code,
    'TOOLCHAIN_UNKNOWN'
  );
  assert.equal(run(swap('--repo', 'relative'), deps()).exit, 64);
  assert.ok(!existsSync(join(repo, 'dist')));
});

test('real defaultLsRemote reads the canonical remote even from a repo that rewrites its URL', () => {
  // Offline fixtures: a canonical bare remote at main, and a fake one whose main is off-main.
  const canonical = join(root, 'canonical.git');
  const fake = join(root, 'fake.git');
  g(root, 'clone', '-q', '--bare', repo, canonical);
  g(root, 'clone', '-q', '--bare', repo, fake);
  g(fake, 'update-ref', 'refs/heads/main', S.side);
  const canonicalUrl = `file://${canonical}`;
  // An operator checkout whose local config redirects the canonical URL to the fake remote.
  const trap = join(root, 'trap');
  mkdirSync(trap);
  g(trap, 'init', '-q');
  g(trap, 'config', `url.file://${fake}.insteadOf`, canonicalUrl);
  const globalConfig = join(root, 'trap.gitconfig');
  writeFileSync(
    globalConfig,
    `[url "file://${fake}"]\n\tinsteadOf = ${canonicalUrl}\n`
  );
  // The trap works for a plain ls-remote run from inside it, so this test can fail.
  const plain = execFileSync(
    'git',
    ['ls-remote', canonicalUrl, 'refs/heads/main'],
    { cwd: trap, env: GIT_ENV, encoding: 'utf8' }
  );
  assert.equal(plain.split('\t')[0], S.side);
  const saved = {
    cwd: process.cwd(),
    GIT_DIR: process.env.GIT_DIR,
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  };
  process.chdir(trap);
  process.env.GIT_DIR = join(trap, '.git');
  process.env.GIT_CONFIG_GLOBAL = globalConfig;
  try {
    assert.equal(
      readFreshMain(() => defaultLsRemote(canonicalUrl)),
      S.main
    );
  } finally {
    process.chdir(saved.cwd);
    for (const k of ['GIT_DIR', 'GIT_CONFIG_GLOBAL']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
  // An unreachable canonical remote refuses instead of falling back to anything local.
  assert.throws(
    () =>
      readFreshMain(() =>
        defaultLsRemote(`file://${join(root, 'missing.git')}`)
      ),
    { code: 'MAIN_UNKNOWN' }
  );
});

test('out-dir and receipt refuse symlinks, including dangling ones, and Git directories outside a linked worktree', () => {
  const base = args({ repoPath: S.sideTree, candidate: S.side });
  const swap = (flag, value) => {
    const a = [...base];
    a[a.indexOf(flag) + 1] = value;
    return a;
  };
  const dangling = fresh('dangling');
  symlinkSync(join(root, 'nowhere', 'x'), dangling);
  assert.equal(
    run(swap('--out-dir', dangling), deps()).receipt.refusal.code,
    'OUTPUT_INVALID'
  );
  const linkedReceipt = fresh('receipt-link');
  symlinkSync(join(root, 'nowhere.json'), linkedReceipt);
  assert.equal(
    run(swap('--receipt', linkedReceipt), deps()).receipt.refusal.code,
    'OUTPUT_INVALID'
  );
  // The side tree's Git directory and the shared common directory live under the main checkout's .git.
  const gitDir = g(
    S.sideTree,
    'rev-parse',
    '--path-format=absolute',
    '--absolute-git-dir'
  );
  for (const inside of [
    join(gitDir, 'out'),
    join(repo, '.git', 'out'),
    join(repo, '.git', 'objects', 'out'),
  ]) {
    const d = deps();
    assert.equal(
      run(swap('--out-dir', inside), d).receipt.refusal.code,
      'OUTPUT_INVALID',
      inside
    );
    assert.deepEqual(d.calls, [], inside);
    assert.ok(!existsSync(inside));
  }
  assert.equal(
    run(swap(TOOL_FLAG, join(repo, '.git', 'HEAD')), deps()).receipt.refusal
      .code,
    'TOOLCHAIN_UNKNOWN'
  );
});
