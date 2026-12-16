import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const REMOTE = 'https://github.com/tutur3u/platform.git';
const SHA = /^[a-f0-9]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
const FETCH_DEPTH = '500';

function cleanGitEnv() {
  return {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };
}

function pinStatePath(env = process.env) {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    !env.RUNNER_TEMP ||
    !RUN_ID.test(String(env.GITHUB_RUN_ID ?? '')) ||
    !RUN_ID.test(String(env.GITHUB_RUN_ATTEMPT ?? ''))
  ) {
    return null;
  }
  return join(
    env.RUNNER_TEMP,
    `main-git-pin-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}.sha`
  );
}

function readObservedHeads(env) {
  const heads = [];
  if (
    env.OBSERVED_MAIN_HEAD !== undefined &&
    env.OBSERVED_MAIN_HEAD !== null &&
    env.OBSERVED_MAIN_HEAD !== ''
  ) {
    const carried = String(env.OBSERVED_MAIN_HEAD).trim();
    assert.match(carried, SHA, 'Recorded main head is invalid');
    heads.push(carried);
  }
  const path = pinStatePath(env);
  if (path && existsSync(path)) {
    const value = readFileSync(path, 'utf8').trim();
    assert.match(value, SHA, 'Recorded main head is invalid');
    if (!heads.includes(value)) heads.push(value);
  }
  return heads;
}

function writeObserved(env, sha) {
  const path = pinStatePath(env);
  if (!path) return;
  writeFileSync(path, `${sha}\n`, { mode: 0o600 });
}

/**
 * Public Git transport keeps the Cloudflare and GitHub tokens out of this check.
 * `production` requires exact tip equality; `main` requires `sha` to be equal to
 * or an ancestor of `refs/heads/main`, and refuses non-fast-forward rewrites.
 */
export function assertProductionGitRef(
  sha,
  exec = execFileSync,
  branch = 'production',
  { env = process.env, previousMainHead, remote = REMOTE } = {}
) {
  assert.match(sha ?? '', SHA);
  assert.ok(
    ['main', 'production'].includes(branch),
    'Unexpected release pin branch'
  );
  const ref = `refs/heads/${branch}`;
  const gitEnv = cleanGitEnv();
  const result = exec('git', ['ls-remote', '--exit-code', remote, ref], {
    cwd: '/',
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
    env: gitEnv,
  });
  const line = String(result ?? '').trimEnd();
  if (branch === 'production') {
    assert.equal(line, `${sha}\t${ref}`, 'Production ref changed before write');
    return { sha, mainHead: sha };
  }

  const match = /^([a-f0-9]{40})\trefs\/heads\/main$/u.exec(line);
  assert.ok(match, 'Cannot resolve refs/heads/main');
  const mainHead = match[1];
  const priors = new Set(readObservedHeads(env));
  if (previousMainHead) {
    assert.match(previousMainHead, SHA, 'Recorded main head is invalid');
    priors.add(previousMainHead);
  }
  if (mainHead === sha && [...priors].every((prior) => prior === mainHead)) {
    writeObserved(env, mainHead);
    return { sha, mainHead };
  }

  const bare = mkdtempSync(join(tmpdir(), 'main-pin-'));
  try {
    const runBare = (args, timeout = 20_000) =>
      exec('git', args, {
        cwd: bare,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout,
        env: gitEnv,
      });
    runBare(['init', '--bare', '-q'], 8000);
    runBare([
      'fetch',
      '--no-tags',
      '--filter=tree:0',
      `--depth=${FETCH_DEPTH}`,
      remote,
      'refs/heads/main:refs/heads/main',
    ]);
    const fetchedMain = String(
      runBare(['rev-parse', '--verify', 'refs/heads/main^{commit}'], 8000) ?? ''
    ).trim();
    assert.match(fetchedMain, SHA, 'Cannot verify fetched refs/heads/main');

    const assertAncestor = (ancestor, descendant, reason) => {
      if (ancestor === descendant) return;
      try {
        runBare(['merge-base', '--is-ancestor', ancestor, descendant], 8000);
      } catch {
        assert.fail(reason);
      }
    };
    assertAncestor(
      mainHead,
      fetchedMain,
      'Main was rewritten during reachability check'
    );
    assertAncestor(
      sha,
      fetchedMain,
      'Source is not reachable from refs/heads/main'
    );
    for (const prior of priors) {
      assertAncestor(prior, fetchedMain, 'Main was rewritten after dispatch');
    }
    writeObserved(env, fetchedMain);
    return { sha, mainHead: fetchedMain };
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  assertProductionGitRef(process.argv[3], undefined, process.argv[2]);
}
