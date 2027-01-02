#!/usr/bin/env node
// Single integration writer only. Pass 1–10 full local commit IDs, oldest
// first. Every source needs the private independent approval described in
// git-guard-landing.mjs. A failed or ambiguous push is never retried.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import {
  verifyLanding,
  verifyLandingApprovals,
  verifyLandingRange,
} from '../../packages/sdk/src/cli/git-guard-landing.mjs';
import { PROTECTED } from './queue-workflow-rules.mjs';

const sha = /^[a-f0-9]{40}$/u;
const candidateRemote = 'origin';
const mainRemote = 'main-writer';

export function verifyRoutes(git) {
  // Ask Git for all effective URLs, including pushInsteadOf rewrites.
  for (const flags of [[], ['--push']]) {
    const url = (name) => git(['remote', 'get-url', ...flags, '--all', name]);
    const candidate = url(candidateRemote);
    const writer = url(mainRemote);
    assert(candidate !== writer, 'Landing remotes must be distinct');
    assert(
      /^https:\/\/github\.com\/tutur3u\/platform(?:\.git)?$/u.test(candidate),
      'Expected the platform HTTPS candidate remote'
    );
    assert(
      writer === 'git@github-landing-writer:tutur3u/platform.git',
      'Expected the platform SSH writer remote'
    );
  }
}

export function pushLanding(git, remote, ref, head) {
  assert.match(head, sha);
  if (remote === mainRemote) {
    assert.equal(ref, 'refs/heads/main', 'Writer can publish only main');
  } else {
    assert.equal(remote, candidateRemote, 'Unknown landing remote');
    const match = /^refs\/heads\/land\/[a-f0-9]{40}-([a-f0-9]{40})$/u.exec(ref);
    assert(match && match[1] === head, 'Expected a matching candidate ref');
  }
  verifyRoutes(git);
  const args = [
    '-c',
    'remote.' + remote + '.mirror=false',
    'push',
    '--no-follow-tags',
    '--recurse-submodules=no',
    remote,
    head + ':' + ref,
  ];
  if (remote === candidateRemote) return git(args);
  // Only the final push may use the dedicated SSH profile.
  return git(args, {
    env: {
      ...process.env,
      GIT_SSH_VARIANT: 'ssh',
      GIT_SSH_COMMAND:
        'ssh -F ~/.ssh/landing-writer/config -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none -o StrictHostKeyChecking=yes',
    },
  });
}

function command(program, args, cwd, extra = {}) {
  return execFileSync(program, args, {
    cwd,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...extra,
  });
}

const gitIn = (cwd) => (args, options) => {
  const raw = command('git', ['--no-replace-objects', ...args], cwd, options);
  return ['diff', 'show'].includes(args[0]) ? raw : raw.trim();
};
function installedGuard(cwd) {
  const state = JSON.parse(
    command('ttr', ['git', 'guard', 'status', '--json', '--repo', cwd], cwd)
  );
  const root = realpathSync(cwd);
  const repo = state.repos.find((item) => item.path === root);
  assert(
    state.landingVersion === 1 &&
      state.enabled === true &&
      state.config.repos.includes('tutur3u/platform') &&
      state.config.ffOnlyBranches.includes('main') &&
      state.config.pullRequestRepos.includes('tutur3u/platform') &&
      state.hook.current &&
      state.hook.globalActive &&
      state.hook.launcher?.present &&
      repo?.guarded &&
      state.gh.active,
    'Install and activate the landing-aware guard before publishing'
  );
  const chain = gitIn(cwd)(['config', '--get', 'ttr-guard.chainHooksPath']);
  assert(chain.startsWith('/'), 'Require an absolute writer hook directory');
  const routeHook = join(chain, 'pre-push');
  accessSync(routeHook, constants.X_OK);
  assert(
    readFileSync(routeHook).equals(
      readFileSync(new URL('./landing-pre-push.sh', import.meta.url))
    ),
    'Unexpected writer route hook'
  );
  const path = join(repo.effectiveHooksPath, 'pre-push');
  accessSync(path, constants.X_OK);
  const hook = readFileSync(path, 'utf8').split('\n');
  for (const key of ['runtime', 'entry']) {
    assert(
      hook.includes(key + "='" + state.hook.launcher[key] + "'"),
      'Unexpected pre-push launcher'
    );
  }
  const { runtime, entry } = state.hook.launcher;
  const actual = JSON.parse(
    command(
      runtime,
      [entry, 'git', 'guard', 'status', '--json', '--repo', cwd],
      cwd
    )
  );
  assert(
    actual.landingVersion === 1 && actual.enabled && actual.home === state.home,
    'Pre-push runtime lacks verified landing support'
  );
}

// The guard refuses these files too, without their names or the way to land them.
export function refuseQueueFiles({ base, head, git }) {
  const range = base + '..' + head;
  // Every commit counts, even if a later one undoes the change.
  const files = git([
    'log',
    '--no-renames',
    '--format=',
    '--name-only',
    range,
    '--',
    ...PROTECTED,
  ])
    .split('\n')
    .filter(Boolean);
  assert(
    !files.length,
    [...new Set(files)].join(', ') +
      ' cannot land directly. Open a pull request and follow "Changing a queue workflow" in apps/docs/build/devops/github-actions-runbook.mdx'
  );
}

function preflight({ base, head, git, cwd }) {
  refuseQueueFiles({ base, head, git });
  verifyLandingRange({ base, head, git });
  verifyLandingApprovals({ base, head, git });
  assert.equal(git(['status', '--porcelain']), '', 'Dirty landing checkout');
  assert(
    !git(['ls-files', '-t'])
      .split('\n')
      .some((line) => line.startsWith('S ')),
    'Use a full checkout for the database guard'
  );
  const scan = [
    '--redact',
    '--ignore-gitleaks-allow',
    '--config',
    '.github/security/gitleaks.toml',
    '--gitleaks-ignore-path',
    '.gitleaksignore',
  ];
  for (const commit of git(['rev-list', base + '..' + head]).split('\n')) {
    const author = 'vhpx <contact@vohoangphuc.com>';
    const body = git(['show', '-s', '--format=%B', commit]);
    const normalized = body
      .replace(/[\p{Cf}\p{Mn}]/gu, '')
      .replace(/[\p{Dash}\s_.]+/gu, '-');
    assert(
      !/co-?author(?:ed)?-?by|generated-?(?:with|by)|🤖|\(cherry-picked-from/iu.test(
        normalized
      ),
      'Review commit attribution'
    );
    const trailers = command('git', ['interpret-trailers', '--parse'], cwd, {
      input: body,
    }).trim();
    assert(
      !trailers || trailers === 'Signed-off-by: ' + author,
      'Unexpected commit trailers'
    );
    // Scan every individual change and message, even if a later commit undoes it.
    command(
      'gitleaks',
      ['git', '--log-opts=' + commit + '^..' + commit, ...scan],
      cwd
    );
    command('gitleaks', ['stdin', ...scan], cwd, { input: body });
  }
  const result = command(
    process.execPath,
    ['scripts/check-public-schema-objects.js'],
    cwd,
    {
      env: { ...process.env, PUBLIC_SCHEMA_BASE_SHA: base },
    }
  );
  assert(
    /public-schema guard: \d+ allowlisted relations,/u.test(result),
    'Database guard did not run'
  );
}

// Refuse to combine the old verdict with a different base. The guard repeats
// the proof against the server-advertised old SHA at the final push.
export async function land(writer) {
  const deadline = Date.now() + 120 * 60_000;
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = writer.fetchMain();
    const head = writer.prepare(base);
    const branch = 'land/' + base + '-' + head;
    writer.publish(branch, head);
    while (true) {
      assert(Date.now() < deadline, 'Landing timed out');
      if (writer.main() !== base) break;
      if (writer.verified(base, head)) {
        writer.recheck(base, head);
        if (writer.main() !== base) break;
        writer.publish('main', head);
        assert.equal(
          writer.main(),
          head,
          'Inspect main before resuming this batch'
        );
        return { base, head, branch };
      }
      await writer.wait();
    }
  }
  throw new Error(
    'Main advanced three times. Reconcile outstanding landing refs.'
  );
}

function execute(sources) {
  assert(
    sources.length >= 1 &&
      sources.length <= 10 &&
      new Set(sources).size === sources.length &&
      sources.every((source) => sha.test(source)),
    'Usage: node scripts/ci/land-main.mjs <commit40> ...'
  );
  const git = gitIn(process.cwd());
  verifyRoutes(git);
  assert.equal(git(['config', 'user.name']), 'vhpx');
  assert.equal(git(['config', 'user.email']), 'contact@vohoangphuc.com');
  process.env.TTR_LANDING_SOURCES = sources.join(',');
  const main = () => {
    const ref = git(['ls-remote', '--exit-code', 'origin', 'refs/heads/main']);
    assert.match(ref, /^[a-f0-9]{40}\trefs\/heads\/main$/u);
    return ref.slice(0, 40);
  };
  const lock = join(userInfo().homedir, '.tuturuuu', 'landing', 'writer.lock');
  mkdirSync(lock, { mode: 0o700 });
  let dir;
  const writer = {
    main,
    fetchMain() {
      git(['fetch', '--no-tags', 'origin', 'refs/heads/main']);
      const base = main();
      for (const file of [
        'scripts/ci/land-main.mjs',
        'scripts/ci/landing-pre-push.sh',
        'packages/sdk/src/cli/git-guard-landing.mjs',
      ]) {
        const local = readFileSync(
          new URL('../../' + file, import.meta.url),
          'utf8'
        );
        assert(
          local === git(['show', base + ':' + file]),
          'Refresh the writer and guard from main'
        );
      }
      return base;
    },
    prepare(base) {
      if (dir) git(['worktree', 'remove', dir]);
      dir = mkdtempSync(join(tmpdir(), 'platform-landing-'));
      console.error('Preparing isolated checkout', dir);
      git(['worktree', 'add', '--detach', dir, base]);
      const candidate = gitIn(dir);
      for (const source of sources) candidate(['cherry-pick', '--ff', source]);
      const head = candidate(['rev-parse', 'HEAD']);
      preflight({ base, head, git: candidate, cwd: dir });
      return head;
    },
    publish(branch, head) {
      installedGuard(dir);
      console.error('Publishing', head, 'to', branch);
      pushLanding(
        gitIn(dir),
        branch === 'main' ? mainRemote : candidateRemote,
        'refs/heads/' + branch,
        head
      );
    },
    verified: (base, head) => verifyLanding({ base, head }),
    recheck: (base, head) =>
      verifyLandingApprovals({ base, head, git: gitIn(dir) }),
    wait: () => sleep(20_000),
  };
  return land(writer)
    .then((result) => {
      console.log(JSON.stringify(result));
      console.error('Verify the main audit before retiring', result.branch);
      git(['worktree', 'remove', dir]);
    })
    .finally(() => rmdirSync(lock));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await execute(process.argv.slice(2));
  } catch (error) {
    // Never print private receipts, subprocess output or a failed command's input.
    console.error(
      error instanceof assert.AssertionError
        ? error.message
        : 'Landing stopped. Check approvals, gate logs, remote refs and the isolated checkout before retrying.'
    );
    process.exitCode = 1;
  }
}
