#!/usr/bin/env node
// ieeai-admin strict publisher entry point.
//
// The only supported mode is STRICT: the candidate must be canonical main and
// must contain the serving source. Every exception, approval or off-main
// request is refused before any Git, network or provider work. An off-main
// publish is a manual Security Desk procedure outside this tool.
//
// Order of operations (each step aborts the run on any refusal or nonzero exit):
//   1. parse arguments; refuse exception and off-main flags (EXCEPTION_UNSUPPORTED);
//   2. read the serving readback file and check its digest, schema and age;
//   3. read fresh main independently from the fixed remote (git ls-remote);
//   4. run the ancestry guard (credentials must not be reachable yet);
//   5. build the exact checked candidate into an out-dir outside the checkout;
//   6. re-read fresh main and re-run the guard: the checkout must still be the
//      clean candidate and main must not have moved;
//   7. bind the receipt to host, toolchain, source and output hashes;
//   8. hand the verified bundle to the provider adapter. The default adapter is
//      held: it loads no credentials and exits 3 with READY_PROVIDER_HELD.
//
// Output: one JSON receipt line on stdout, also written to --receipt.
// Exit codes: 0 published, 2 refused, 3 ready but provider held, 64 usage.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { arch, hostname, platform, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GIT_ENV, runGuard } from './publish-ancestry-guard.mjs';
import {
  assertDescriptorUnchanged,
  createOutDir,
  gitIdentity,
  hashOpenedFile,
  newPathOutside,
  pinToolchain,
  protectedRoots,
  readBoundedFile,
  Refusal,
  requireGuardGit,
  requireTrustedDistributionEntry,
  TRUSTED_PATH,
  trustedGit,
  verifyOutDir,
  verifyToolchain,
  withReadDescriptor,
  writeReceiptAt,
} from './publish-paths.mjs';

export { Refusal };

export const PUBLISHER = 'ieeai-admin-strict-publish';
export const PUBLISHER_VERSION = 1;
export const CANONICAL_REMOTE = 'https://github.com/tutur3u/ieeai-admin.git';
export const WORKER_NAME = 'ieeai-admin';
export const READBACK_SCHEMA = 'ieeai-admin-serving-readback/v1';
export const READBACK_MAX_AGE_MS = 15 * 60_000;
export const READBACK_MAX_SKEW_MS = 60_000;
const READBACK_MAX_BYTES = 16 * 1024;
const READBACK_FIELDS = [
  'schema',
  'worker',
  'captured_at',
  'captured_by',
  'deployment_id',
  'version_id',
  'percentage',
  'annotation',
  'source_sha',
];
const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const HERE = dirname(fileURLToPath(import.meta.url));

// Flags that ask for anything other than strict mode. They are refused, never ignored.
const EXCEPTION_FLAGS = new Set([
  '--exception',
  '--approval',
  '--approval-sha256',
  '--allow-off-main',
  '--off-main',
  '--force',
  '--skip-guard',
  '--canonical-ref',
  '--main-sha',
  '--now',
  '--mode',
]);
const VALUE_FLAGS = {
  '--repo': 'repo',
  '--candidate-sha': 'candidateSha',
  '--serving-readback': 'servingReadback',
  '--serving-readback-sha256': 'servingReadbackSha256',
  '--out-dir': 'outDir',
  '--receipt': 'receipt',
  '--wrangler': 'wrangler',
};

class Usage extends Error {}

export function parseArgs(argv) {
  // Scan every argument first, so an exception request is refused even beside a malformed one.
  for (let i = 0; i < argv.length; i++) {
    const flag = String(argv[i]).split('=')[0];
    if (!EXCEPTION_FLAGS.has(flag)) continue;
    if (
      argv[i] === '--mode=strict' ||
      (argv[i] === '--mode' && argv[i + 1] === 'strict')
    )
      continue;
    throw new Refusal(
      'EXCEPTION_UNSUPPORTED',
      `${flag} is not supported: this publisher runs strict mode only; off-main publishing is a manual Security Desk procedure`
    );
  }
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mode=strict') continue;
    if (argv[i] === '--mode') {
      i++;
      continue;
    }
    const key = VALUE_FLAGS[argv[i]];
    if (!key) throw new Usage(`unknown argument ${argv[i]}`);
    if (out[key] !== undefined) throw new Usage(`${argv[i]} given twice`);
    const v = argv[++i];
    if (v === undefined || v.startsWith('--'))
      throw new Usage(`${argv[i - 1]} needs a value`);
    out[key] = v;
  }
  for (const [flag, key] of Object.entries(VALUE_FLAGS))
    if (out[key] === undefined) throw new Usage(`${flag} is required`);
  for (const key of [
    'repo',
    'servingReadback',
    'outDir',
    'receipt',
    'wrangler',
  ]) {
    if (!isAbsolute(out[key]))
      throw new Usage(`${key} must be an absolute path`);
  }
  if (!SHA.test(out.candidateSha))
    throw new Usage('--candidate-sha must be 40 lowercase hex');
  if (!DIGEST.test(out.servingReadbackSha256))
    throw new Usage('--serving-readback-sha256 must be 64 lowercase hex');
  return out;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function checkServingReadback(path, expectedSha256, nowMs) {
  const bytes = readBoundedFile(path, READBACK_MAX_BYTES, 'SERVING_UNKNOWN');
  const digest = sha256(bytes);
  if (digest !== expectedSha256)
    throw new Refusal(
      'SERVING_NOT_BOUND',
      'readback digest does not match --serving-readback-sha256'
    );
  let r;
  try {
    r = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Refusal('SERVING_UNSUPPORTED', 'readback is not JSON');
  }
  if (!r || typeof r !== 'object' || Array.isArray(r))
    throw new Refusal('SERVING_UNSUPPORTED', 'readback is not an object');
  const keys = Object.keys(r).sort();
  if (keys.join() !== [...READBACK_FIELDS].sort().join()) {
    throw new Refusal(
      'SERVING_UNSUPPORTED',
      `readback fields must be exactly ${READBACK_FIELDS.join(',')}`
    );
  }
  if (r.schema !== READBACK_SCHEMA)
    throw new Refusal(
      'SERVING_UNSUPPORTED',
      `schema must be ${READBACK_SCHEMA}`
    );
  if (r.worker !== WORKER_NAME)
    throw new Refusal('SERVING_UNSUPPORTED', `worker must be ${WORKER_NAME}`);
  // A split rollout has more than one serving source; strict mode cannot reason about it.
  if (r.percentage !== 100)
    throw new Refusal(
      'SERVING_UNSUPPORTED',
      'serving version must take 100% of traffic'
    );
  for (const f of [
    'captured_by',
    'deployment_id',
    'version_id',
    'annotation',
  ]) {
    if (typeof r[f] !== 'string' || !r[f].trim())
      throw new Refusal(
        'SERVING_UNSUPPORTED',
        `${f} must be a non-empty string`
      );
  }
  if (!SHA.test(r.source_sha))
    throw new Refusal('SERVING_UNKNOWN', 'source_sha must be 40 lowercase hex');
  if (r.annotation.split(' ')[0] !== r.source_sha) {
    throw new Refusal(
      'SERVING_UNKNOWN',
      'deployment annotation does not name source_sha; serving source is not provable'
    );
  }
  if (
    typeof r.captured_at !== 'string' ||
    !ISO_UTC.test(r.captured_at) ||
    Number.isNaN(Date.parse(r.captured_at))
  ) {
    throw new Refusal(
      'SERVING_UNSUPPORTED',
      'captured_at must be UTC ISO-8601 ending in Z'
    );
  }
  const age = nowMs - Date.parse(r.captured_at);
  if (age < -READBACK_MAX_SKEW_MS)
    throw new Refusal('SERVING_UNSUPPORTED', 'captured_at is in the future');
  if (age > READBACK_MAX_AGE_MS)
    throw new Refusal(
      'SERVING_STALE',
      `readback is older than ${READBACK_MAX_AGE_MS / 60_000} minutes`
    );
  return { sha256: digest, ...r };
}

// Fresh main from the fixed canonical remote, never from the checkout's own refs or config.
// Git runs outside any repository: a fresh empty cwd, no discoverable or explicit Git directory,
// and no user or system config, so no url.*.insteadOf, proxy or TLS setting can redirect the read.
export const LS_REMOTE_ENV = Object.freeze({
  ...GIT_ENV,
  GIT_CEILING_DIRECTORIES: '/',
  GIT_DIR: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
});
export function defaultLsRemote(remote = CANONICAL_REMOTE, git = trustedGit()) {
  const cwd = mkdtempSync(join(tmpdir(), 'ieeai-ls-remote-'));
  try {
    return execFileSync(
      git,
      [
        '-c',
        'core.hooksPath=/dev/null',
        'ls-remote',
        '--end-of-options',
        remote,
        'refs/heads/main',
      ],
      {
        cwd,
        env: { PATH: TRUSTED_PATH, ...LS_REMOTE_ENV },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
      }
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function readFreshMain(lsRemote) {
  let out;
  try {
    out = lsRemote();
  } catch {
    throw new Refusal(
      'MAIN_UNKNOWN',
      `git ls-remote ${CANONICAL_REMOTE} failed`
    );
  }
  const lines = String(out ?? '')
    .split('\n')
    .filter(Boolean);
  if (lines.length !== 1)
    throw new Refusal(
      'MAIN_UNKNOWN',
      `expected one refs/heads/main line, got ${lines.length}`
    );
  const [sha, ref, ...rest] = lines[0].split('\t');
  if (rest.length || ref !== 'refs/heads/main' || !SHA.test(sha))
    throw new Refusal('MAIN_UNKNOWN', 'unparseable ls-remote output');
  return sha;
}

export function hashTree(dir, validateEntry) {
  const files = [];
  const walk = (entry, path, root = false) => {
    try {
      withReadDescriptor(entry, (fd, st) => {
        validateEntry?.(path, st);
        if (st.isDirectory()) {
          // Linux can address children through the open directory. On macOS
          // enumeration uses the existing trusted directory pathname.
          const directory =
            platform() === 'linux' ? `/proc/self/fd/${fd}` : entry;
          for (const name of readdirSync(directory).sort())
            walk(join(directory, name), join(path, name));
          assertDescriptorUnchanged(fd, st);
          return;
        }
        if (root)
          throw new Refusal(
            'OUTPUT_CHANGED',
            'build output root is not a directory'
          );
        if (!st.isFile())
          throw new Refusal(
            'BUILD_FAILED',
            `build output contains a non-regular file: ${relative(dir, path)}`
          );
        files.push({
          path: relative(dir, path).split(sep).join('/'),
          sha256: hashOpenedFile(fd, st),
          bytes: st.size,
        });
      });
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (validateEntry)
        throw new Refusal(
          'TOOLCHAIN_UNKNOWN',
          'cannot read a stable distribution entry'
        );
      throw new Refusal(
        root ? 'OUTPUT_CHANGED' : 'BUILD_FAILED',
        `cannot read a stable build output entry: ${relative(dir, path) || '.'}`
      );
    }
  };
  walk(dir, dir, true);
  if (!files.length)
    throw new Refusal('BUILD_FAILED', 'build produced no output');
  return {
    files,
    sha256: sha256(files.map((f) => `${f.sha256}  ${f.path}\n`).join('')),
  };
}

// Build with the pinned wrangler binary in dry-run mode: bundles the Worker, never contacts the provider.
export function defaultBuild({ repo, outDir, wrangler, env, node }) {
  const r = spawnSync(
    node,
    [wrangler, 'deploy', '--dry-run', '--outdir', outDir],
    {
      cwd: repo,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 10 * 60_000,
    }
  );
  return { status: r.status ?? 1, signal: r.signal ?? null };
}

export function defaultToolchain({ wrangler, env, git, node }) {
  const version = (cmd, args) => {
    const r = spawnSync(cmd, args, {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
    if (r.status !== 0)
      throw new Refusal(
        'TOOLCHAIN_UNKNOWN',
        `${cmd} ${args.join(' ')} exited ${r.status}`
      );
    return r.stdout.trim().split('\n').pop();
  };
  return {
    node: process.version,
    git: version(git, ['--version']),
    wrangler: version(node, [wrangler, '--version']),
  };
}

export const heldProvider = Object.freeze({
  held: true,
  publish() {
    throw new Refusal(
      'READY_PROVIDER_HELD',
      'provider adapter is held; no credential was loaded and nothing was published'
    );
  },
});

function sourceHashes() {
  return {
    publisher_sha256: sha256(readFileSync(join(HERE, 'strict-publish.mjs'))),
    paths_sha256: sha256(readFileSync(join(HERE, 'publish-paths.mjs'))),
    guard_sha256: sha256(
      readFileSync(join(HERE, 'publish-ancestry-guard.mjs'))
    ),
  };
}

// The guard result must be a strict NORMAL pass for exactly these inputs.
function requireGuardPass(g, phase, { candidateSha, servingSha, mainSha }) {
  if (g.decision !== 'PASS')
    throw new Refusal(
      'GUARD_REFUSED',
      `${phase}: ${g.refusal?.code ?? 'unknown'}`
    );
  if (g.mode !== 'NORMAL' || g.exception !== null)
    throw new Refusal(
      'GUARD_REFUSED',
      `${phase}: mode ${g.mode} is not strict`
    );
  if (
    g.candidate_sha !== candidateSha ||
    g.head_sha !== candidateSha ||
    g.serving_sha !== servingSha ||
    g.canonical_main_sha !== mainSha
  ) {
    throw new Refusal(
      'GUARD_REFUSED',
      `${phase}: guard result does not bind this candidate, serving and main`
    );
  }
}

// Credential-free environment for child processes: the guard has already proven none is present.
function childEnv(env) {
  const keep = ['HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'XDG_CONFIG_HOME'];
  return {
    ...Object.fromEntries(
      keep.filter((k) => env[k] !== undefined).map((k) => [k, env[k]])
    ),
    PATH: TRUSTED_PATH,
  };
}

export function runStrictPublish(argv, deps = {}) {
  const d = {
    env: process.env,
    now: () => Date.now(),
    lsRemote: defaultLsRemote,
    guard: runGuard,
    build: defaultBuild,
    toolchain: defaultToolchain,
    provider: heldProvider,
    trustedGit,
    host: () => ({ hostname: hostname(), platform: platform(), arch: arch() }),
    ...deps,
  };
  const receipt = {
    publisher: PUBLISHER,
    version: PUBLISHER_VERSION,
    mode: 'STRICT',
    status: 'REFUSED',
    refusal: null,
    started_at: new Date(d.now()).toISOString(),
    finished_at: null,
    host: null,
    toolchain: null,
    source: null,
    canonical_remote: CANONICAL_REMOTE,
    git: null,
    candidate_sha: null,
    serving: null,
    main: null,
    guard_preflight: null,
    guard_postbuild: null,
    build: null,
    provider: null,
  };
  let opts = null,
    receiptDest = null,
    exit = 2;
  try {
    try {
      opts = parseArgs(argv);
    } catch (e) {
      if (e instanceof Usage) {
        receipt.refusal = { code: 'USAGE', detail: e.message };
        return { exit: 64, receipt, opts, receiptDest };
      }
      throw e;
    }
    receipt.candidate_sha = opts.candidateSha;
    receipt.source = sourceHashes();
    // Git is the fixed system executable, both here and on the path the guard searches.
    const git = d.trustedGit();
    requireGuardGit(git, process.env.PATH);
    const gitPin = pinToolchain(git, [], 'Git');
    receipt.git = gitIdentity(git, gitPin);
    const guarded = (inputs) => {
      verifyToolchain(gitPin);
      requireGuardGit(gitPin.path, TRUSTED_PATH);
      const prior = process.env.PATH;
      try {
        process.env.PATH = TRUSTED_PATH;
        return d.guard(inputs, d.env);
      } finally {
        if (prior === undefined) delete process.env.PATH;
        else process.env.PATH = prior;
      }
    };
    const roots = protectedRoots(opts.repo, git);
    // Each path is validated once, kept, and re-verified right before it is used.
    receiptDest = {
      ...newPathOutside(resolve(opts.receipt), roots, '--receipt'),
      roots,
    };
    const outDest = newPathOutside(resolve(opts.outDir), roots, '--out-dir');
    const tool = pinToolchain(opts.wrangler, roots, '--wrangler');

    const node = pinToolchain(process.execPath, roots, 'Node');
    const dist = join(dirname(dirname(tool.path)), 'wrangler-dist');
    const packageDigest = lstatSync(dist, { throwIfNoEntry: false })
      ? hashTree(dist, requireTrustedDistributionEntry).sha256
      : null;
    if (
      !packageDigest &&
      (d.build === defaultBuild || d.toolchain === defaultToolchain)
    )
      throw new Refusal('TOOLCHAIN_UNKNOWN', 'missing installed distribution');
    const verifyBuildTools = () => {
      verifyToolchain(tool);
      verifyToolchain(node);
      if (
        packageDigest &&
        hashTree(dist, requireTrustedDistributionEntry).sha256 !== packageDigest
      )
        throw new Refusal(
          'TOOLCHAIN_CHANGED',
          'installed distribution changed'
        );
    };

    const serving = checkServingReadback(
      opts.servingReadback,
      opts.servingReadbackSha256,
      d.now()
    );
    receipt.serving = serving;
    const freshMain = () => {
      verifyToolchain(gitPin);
      return readFreshMain(() => d.lsRemote(CANONICAL_REMOTE, gitPin.path));
    };
    const mainSha = freshMain();
    receipt.main = { sha: mainSha, read_at: new Date(d.now()).toISOString() };
    const bind = {
      candidateSha: opts.candidateSha,
      servingSha: serving.source_sha,
      mainSha,
    };
    const guardOpts = {
      repo: opts.repo,
      mainSha,
      servingSha: serving.source_sha,
      candidateSha: opts.candidateSha,
    };

    receipt.guard_preflight = guarded(guardOpts);
    requireGuardPass(receipt.guard_preflight, 'preflight', bind);

    const out = createOutDir(outDest, roots);
    const outDir = out.path;
    const env = childEnv(d.env);
    receipt.host = d.host();
    verifyBuildTools();
    receipt.toolchain = {
      ...d.toolchain({
        wrangler: tool.path,
        env,
        git: gitPin.path,
        node: node.path,
      }),
      wrangler_path: tool.path,
      wrangler_sha256: tool.sha256,
      distribution_sha256: packageDigest,
      node_path: node.path,
      node_sha256: node.sha256,
    };

    verifyBuildTools();
    verifyOutDir(out, roots);
    const b = d.build({
      repo: opts.repo,
      outDir,
      wrangler: tool.path,
      node: node.path,
      env,
    });
    receipt.build = {
      status: b?.status ?? null,
      signal: b?.signal ?? null,
      out_dir: outDir,
    };
    verifyBuildTools();
    verifyOutDir(out, roots);
    if (b?.status !== 0 || b?.signal)
      throw new Refusal(
        'BUILD_FAILED',
        `build exited ${b?.status ?? 'unknown'}${b?.signal ? ` (${b.signal})` : ''}`
      );
    receipt.build.output = hashTree(outDir);

    const mainAfter = freshMain();
    if (mainAfter !== mainSha)
      throw new Refusal(
        'MAIN_MOVED',
        `main moved during the build: ${mainSha} -> ${mainAfter}`
      );
    receipt.guard_postbuild = guarded(guardOpts);
    requireGuardPass(receipt.guard_postbuild, 'postbuild', bind);

    // Credentials may be loaded only inside the provider adapter, after both guard passes.
    verifyOutDir(out, roots);
    receipt.provider = { held: Boolean(d.provider.held) };
    const published = d.provider.publish({
      candidateSha: opts.candidateSha,
      servingSha: serving.source_sha,
      mainSha,
      outDir,
      outputSha256: receipt.build.output.sha256,
    });
    receipt.provider.result = published ?? null;
    receipt.status = 'PUBLISHED';
    exit = 0;
  } catch (e) {
    if (e instanceof Refusal && e.code === 'READY_PROVIDER_HELD') {
      receipt.status = 'READY_PROVIDER_HELD';
      exit = 3;
    } else {
      receipt.status = 'REFUSED';
      exit = 2;
    }
    receipt.refusal =
      e instanceof Refusal
        ? { code: e.code, detail: e.detail }
        : { code: 'INTERNAL_ERROR', detail: 'unexpected publisher error' };
  }
  receipt.finished_at = new Date(d.now()).toISOString();
  return { exit, receipt, opts, receiptDest };
}

export function main(argv, deps = {}, out = process.stdout) {
  const { exit, receipt, receiptDest } = runStrictPublish(argv, deps);
  out.write(JSON.stringify(receipt) + '\n');
  // Only a destination that passed validation is written; otherwise stdout is the receipt.
  if (receiptDest) {
    try {
      writeReceiptAt(receiptDest, receiptDest.roots, receipt);
    } catch {
      process.stderr.write(
        'could not write --receipt; the stdout line is the only receipt\n'
      );
      return exit === 0 ? 2 : exit;
    }
  }
  return exit;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
