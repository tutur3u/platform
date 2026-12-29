import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { firstOnPath } from './git-guard-status';

const bun = firstOnPath('bun');
const suite = bun ? describe : describe.skip;
const entry = resolve(__dirname, 'index.ts');

let root = '';
let env: NodeJS.ProcessEnv = {};
let guardHome = '';

function git(args: string[], cwd: string, extra: NodeJS.ProcessEnv = {}) {
  return spawnSync('git', args, {
    cwd,
    env: { ...env, ...extra },
    encoding: 'utf8',
  });
}

function ttr(args: string[], cwd = root) {
  return spawnSync(bun!, [entry, ...args], { cwd, env, encoding: 'utf8' });
}

function makeRemote(slug: string) {
  const bare = join(root, 'remotes', `${slug}.git`);
  mkdirSync(bare, { recursive: true });
  git(['init', '--bare', '-b', 'main', bare], root);
  const seed = join(root, `seed-${slug.replace('/', '-')}`);
  git(['clone', bare, seed], root);
  writeFileSync(join(seed, 'README.md'), 'seed\n');
  git(['add', '.'], seed);
  git(['commit', '-m', 'seed'], seed);
  git(['push', 'origin', 'HEAD:main'], seed, {
    GIT_CONFIG_GLOBAL: '/dev/null',
  });
  return bare;
}

function clone(bare: string, name: string) {
  const work = join(root, name);
  git(['clone', bare, work], root);
  return work;
}

function commit(work: string, file: string) {
  writeFileSync(join(work, file), `${file}\n`);
  git(['add', '.'], work);
  git(['commit', '-m', file], work);
}

const remoteHas = (bare: string, branch: string) =>
  git(['rev-parse', '--verify', `refs/heads/${branch}`], bare).status === 0;

const log = () =>
  readFileSync(join(guardHome, 'log.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

suite('ttr git guard pre-push (real git)', { timeout: 60_000 }, () => {
  let guarded = '';
  let other = '';
  let work = '';

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'ttr-git-guard-'));
    guardHome = join(root, 'guard');
    const gitconfig = join(root, 'gitconfig');
    writeFileSync(
      gitconfig,
      '[user]\n\tname = Guard Test\n\temail = guard@example.invalid\n[init]\n\tdefaultBranch = main\n'
    );
    env = {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: tmpdir(),
      GIT_CONFIG_GLOBAL: gitconfig,
      GIT_CONFIG_NOSYSTEM: '1',
      TTR_GIT_GUARD_HOME: guardHome,
      TTR_RESOURCES_HOME: join(root, 'resources'),
      TUTURUUU_CONFIG: join(root, 'ttr-config.json'),
    };
    guarded = makeRemote('upskii/platform');
    other = makeRemote('someone/else');
    work = clone(guarded, 'work');
    // Model a repository hook that checks queued main commits. The guard
    // itself checks ancestry and must forward all refs to the next hook.
    mkdirSync(join(work, '.githooks'));
    writeFileSync(
      join(work, '.githooks', 'pre-push'),
      `#!/bin/sh
while read -r local_ref local_sha remote_ref remote_sha; do
  if [ "$remote_ref" = refs/heads/main ] && [ "$local_sha" != "$QUEUED_SHA" ]; then
    echo "fixture: main commit is not queued" >&2
    exit 1
  fi
done
echo chained >> ${JSON.stringify(join(root, 'chained.txt'))}\n`
    );
    chmodSync(join(work, '.githooks', 'pre-push'), 0o755);
    git(['config', 'core.hooksPath', '.githooks'], work);
    // Keep the fixture hook out of commits so branch switches never drop it.
    writeFileSync(join(work, '.git', 'info', 'exclude'), '.githooks/\n');

    mkdirSync(join(root, '.claude'));
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({ theme: 'dark' })
    );
    const install = ttr([
      'git',
      'guard',
      'install',
      '--repo',
      work,
      '--shell',
      'none',
      '--machine',
      'test-box',
      '--allow-branch',
      'guard-allowed/*',
      '--agents',
    ]);
    expect(install.stderr).toBe('');
    expect(install.status).toBe(0);
  }, 60_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('installs globally and repoints the bypassing clone', () => {
    expect(
      git(['config', '--global', 'core.hooksPath'], root).stdout.trim()
    ).toBe(join(guardHome, 'hooks'));
    expect(git(['config', 'core.hooksPath'], work).stdout.trim()).toBe(
      join(guardHome, 'hooks')
    );
    expect(
      git(['config', 'ttr-guard.chainHooksPath'], work).stdout.trim()
    ).toBe('.githooks');
  });

  it('allows a new work branch but refuses further updates', () => {
    git(['checkout', '-b', 'guard-probe/test'], work);
    commit(work, 'probe.txt');
    const push = git(['push', 'origin', 'HEAD:guard-probe/test'], work);
    expect(push.status).toBe(0);
    expect(remoteHas(guarded, 'guard-probe/test')).toBe(true);
    expect(readFileSync(join(root, 'chained.txt'), 'utf8')).toBe('chained\n');
    expect(log().at(-1)).toMatchObject({
      event: 'allowed',
      kind: 'push',
      repo: 'upskii/platform',
      ref: 'guard-probe/test',
      code: 'new-branch',
      machine: 'test-box',
    });

    commit(work, 'update.txt');
    const ref = 'refs/heads/guard-probe/test';
    const before = git(['rev-parse', ref], guarded).stdout;
    const update = git(['push', 'origin', 'HEAD:guard-probe/test'], work);
    expect(update.status).not.toBe(0);
    expect(update.stderr).toContain('pushes a non-main branch');
    expect(update.stderr).toContain('git push origin HEAD:main');
    expect(git(['rev-parse', ref], guarded).stdout).toBe(before);
    expect(readFileSync(join(root, 'chained.txt'), 'utf8')).toBe('chained\n');
    expect(log().at(-1)).toMatchObject({
      event: 'refused',
      kind: 'push',
      repo: 'upskii/platform',
      ref: 'guard-probe/test',
      code: 'existing-branch',
      machine: 'test-box',
    });
  });

  it('blocks the whole push when a protected ref would be created', () => {
    const push = git(
      ['push', 'origin', 'HEAD:guard-probe/extra', 'HEAD:production'],
      work
    );
    expect(push.status).not.toBe(0);
    expect(push.stderr).toContain('would create a protected branch');
    expect(push.stderr).toContain('cannot be overridden');
    expect(remoteHas(guarded, 'production')).toBe(false);
    expect(remoteHas(guarded, 'guard-probe/extra')).toBe(false);
  });

  it('respects a chained queue check on a fast-forward to main', () => {
    git(['checkout', 'main'], work);
    commit(work, 'ff.txt');
    const chained = join(root, 'chained.txt');
    writeFileSync(chained, '');
    const before = git(['rev-parse', 'main'], guarded).stdout;
    const denied = git(
      ['push', 'origin', 'HEAD:main', 'HEAD:guard-probe/mixed'],
      work
    );
    expect(denied.status).not.toBe(0);
    expect(denied.stderr).toContain('fixture: main commit is not queued');
    expect(git(['rev-parse', 'main'], guarded).stdout).toBe(before);
    expect(remoteHas(guarded, 'guard-probe/mixed')).toBe(false);
    expect(readFileSync(chained, 'utf8')).toBe('');
    const queued = git(['rev-parse', 'HEAD'], work).stdout.trim();
    const push = git(['push', 'origin', 'HEAD:main'], work, {
      QUEUED_SHA: queued,
    });
    expect(git(['rev-parse', 'main'], guarded).stdout.trim()).toBe(queued);
    expect(push.stderr).not.toContain('refused');
    expect(push.status).toBe(0);
    expect(readFileSync(chained, 'utf8')).toBe('chained\n');
  });

  it('refuses a non-fast-forward push to main even with --force', () => {
    git(['reset', '--hard', 'HEAD~1'], work);
    commit(work, 'diverged.txt');
    const before = git(['rev-parse', 'main'], guarded).stdout;
    const push = git(['push', '--force', 'origin', 'HEAD:main'], work);
    expect(push.status).not.toBe(0);
    expect(push.stderr).toContain('is not a fast-forward');
    expect(push.stderr).toContain('cannot be overridden');

    // Let the fixture hook accept HEAD so only the guard blocks the rewrite.
    const mixed = git(
      ['push', '--force', 'origin', 'HEAD:main', 'HEAD:guard-probe/forced'],
      work,
      { QUEUED_SHA: git(['rev-parse', 'HEAD'], work).stdout.trim() }
    );
    expect(mixed.status).not.toBe(0);
    expect(mixed.stderr).toContain('main: is not a fast-forward');
    expect(mixed.stderr).toContain('cannot be overridden');
    expect(git(['rev-parse', 'main'], guarded).stdout).toBe(before);
    expect(remoteHas(guarded, 'guard-probe/forced')).toBe(false);
    git(['fetch', 'origin'], work);
    git(['reset', '--hard', 'origin/main'], work);
  });

  it('refuses deleting main', () => {
    const push = git(['push', 'origin', ':main'], work);
    expect(push.status).not.toBe(0);
    expect(push.stderr).toContain('would delete a protected branch');
    expect(remoteHas(guarded, 'main')).toBe(true);
  });

  it('allows an allowlisted branch', () => {
    const push = git(['push', 'origin', 'HEAD:guard-allowed/one'], work);
    expect(push.status).toBe(0);
    expect(remoteHas(guarded, 'guard-allowed/one')).toBe(true);
  });

  it('updates an existing release-please branch but never creates one', () => {
    const main = git(['rev-parse', 'refs/heads/main'], guarded).stdout.trim();
    git(['branch', 'release-please--branches--main', main], guarded);
    commit(work, 'release.txt');
    const update = git(
      ['push', 'origin', 'HEAD:release-please--branches--main'],
      work
    );
    expect(update.status).toBe(0);
    const create = git(
      ['push', 'origin', 'HEAD:release-please--branches--other'],
      work
    );
    expect(create.status).not.toBe(0);
    git(['reset', '--hard', 'origin/main'], work);
  });

  it('consumes a logged, single-use override', () => {
    git(['checkout', '-b', 'guard-override/x'], work);
    const create = git(['push', 'origin', 'HEAD:guard-override/x'], work);
    expect(create.status).toBe(0);
    commit(work, 'override.txt');
    const missing = ttr([
      'git',
      'guard',
      'allow-once',
      '--kind',
      'push',
      '--repo',
      'upskii/platform',
      '--ref',
      'guard-override/x',
      '--approved-by',
      'USER',
    ]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('--reason');
    const created = ttr([
      'git',
      'guard',
      'allow-once',
      '--kind',
      'push',
      '--repo',
      'upskii/platform',
      '--ref',
      'guard-override/x',
      '--reason',
      'test exception',
      '--approved-by',
      'USER',
    ]);
    expect(created.status).toBe(0);
    const first = git(['push', 'origin', 'HEAD:guard-override/x'], work);
    expect(first.status).toBe(0);
    expect(first.stderr).toContain('allowed once by override');
    expect(remoteHas(guarded, 'guard-override/x')).toBe(true);
    const events = log().map((entry) => entry.event);
    expect(events).toContain('override-created');
    expect(events).toContain('override-consumed');
    commit(work, 'override-2.txt');
    const second = git(['push', 'origin', 'HEAD:guard-override/x'], work);
    expect(second.status).not.toBe(0);
    expect(second.stderr).toContain('pushes a non-main branch');
    git(['checkout', 'main'], work);
  });

  describe('where main takes pull requests', () => {
    let bare = '';
    let clean = '';
    const main = () => git(['rev-parse', 'main'], bare).stdout;

    beforeAll(() => {
      bare = makeRemote('tutur3u/platform');
      clean = clone(bare, 'pull-requests');
      git(['remote', 'add', 'second', bare], clean);
      git(['config', 'push.default', 'upstream'], clean);
      commit(clean, 'change.txt');
      git(['branch', '--track', 'tracks-main', 'origin/main'], clean);
    });

    it.each([
      ['HEAD:main', ['origin', 'HEAD:main']],
      ['a forced push', ['--force', 'origin', 'HEAD:main']],
      ['a plus refspec', ['origin', '+HEAD:main']],
      ['the full ref', ['origin', 'HEAD:refs/heads/main']],
      ['the branch name', ['origin', 'main']],
      ['a plain push', []],
      ['--all', ['--all', 'origin']],
      ['--mirror', ['--mirror', 'origin']],
      ['a second remote', ['second', 'HEAD:main']],
      ['next to a new branch', ['origin', 'HEAD:main', 'HEAD:feat/mixed']],
    ])('refuses main through %s', (_name, args) => {
      const before = main();
      const logged = log().length;
      const push = git(['push', ...args], clean);
      expect(push.status).not.toBe(0);
      expect(push.stderr).toContain('requires scripts/ci/land-main.mjs');
      expect(log().slice(logged)).toContainEqual(
        expect.objectContaining({
          event: 'refused',
          repo: 'tutur3u/platform',
          ref: 'main',
          code: 'landing-required',
        })
      );
      expect(main()).toBe(before);
      expect(remoteHas(bare, 'feat/mixed')).toBe(false);
    });

    it('names the verified landing path in one line', () => {
      const push = git(['push', 'origin', 'HEAD:main'], clean);
      expect(push.stderr.match(/ttr git guard: .*\n/gu)).toEqual([
        'ttr git guard: main on tutur3u/platform requires scripts/ci/land-main.mjs with approved commits and exact Test and Types verdicts before main.\n',
      ]);
      expect(push.stderr).not.toContain('allow-once');
    });

    it('refuses a push from a branch that tracks main', () => {
      const before = main();
      git(['checkout', 'tracks-main'], clean);
      commit(clean, 'tracked.txt');
      const push = git(['push'], clean);
      expect(push.status).not.toBe(0);
      expect(push.stderr).toContain('ttr git guard: main on tutur3u/platform');
      expect(main()).toBe(before);
      git(['checkout', 'main'], clean);
    });

    it('lets a work branch grow and guards a rewrite', () => {
      git(['checkout', '-b', 'feat/change'], clean);
      expect(git(['push', 'origin', 'HEAD:feat/change'], clean).status).toBe(0);
      commit(clean, 'fix.txt');
      const update = git(['push', 'origin', 'HEAD:feat/change'], clean);
      expect(update.status).toBe(0);
      const tip = git(['rev-parse', 'feat/change'], bare).stdout;
      expect(tip).toBe(git(['rev-parse', 'HEAD'], clean).stdout);

      git(['commit', '--amend', '-m', 'rewritten'], clean);
      const forced = ['push', '--force', 'origin', 'HEAD:feat/change'];
      const refused = git(forced, clean);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('feat/change: is not a fast-forward');
      expect(refused.stderr).toContain('allow-once --kind push');
      const lease = git(
        ['push', '--force-with-lease', 'origin', 'HEAD:feat/change'],
        clean
      );
      expect(lease.stderr).toContain('feat/change: is not a fast-forward');
      expect(git(['rev-parse', 'feat/change'], bare).stdout).toBe(tip);
      git(['checkout', 'main'], clean);

      expect(git(['push', 'origin', ':feat/change'], clean).status).toBe(0);
      expect(remoteHas(bare, 'feat/change')).toBe(false);
      expect(log().at(-1)).toMatchObject({
        ref: 'feat/change',
        code: 'delete-allowed',
        sha: tip.trim(),
      });
    });

    it('reads the texts of new commits only', () => {
      // A credited commit that is already on GitHub, as from a squash merge.
      const seed = clone(bare, 'credited');
      git(['commit', '--allow-empty', '-m', 'old\n\nCo-authored-by: a'], seed);
      git(['push', 'origin', 'HEAD:main'], seed, {
        GIT_CONFIG_GLOBAL: '/dev/null',
      });
      git(['fetch', 'origin'], clean);
      git(['checkout', '-b', 'feat/texts', 'origin/main'], clean);
      const signed = 'fix: y\n\nSigned-off-by: vhpx <contact@vohoangphuc.com>';
      git(['commit', '--allow-empty', '-m', signed], clean);
      const push = ['push', 'origin', 'HEAD:feat/texts'];
      expect(git(push, clean).status).toBe(0);

      const line = 'Co-Authored-By: Someone <a@example.org>';
      git(['commit', '--allow-empty', '-m', `fix: z\n\n${line}`], clean);
      const sha = git(['rev-parse', '--short=12', 'HEAD'], clean).stdout.trim();
      const refused = git(push, clean);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain(`${sha}: ${line}`);
      expect(refused.stderr).not.toContain('Co-authored-by: a');
      expect(log().at(-1)).toMatchObject({ code: 'commit-text' });
      const fresh = git(['push', 'origin', 'HEAD:feat/texts-2'], clean);
      expect(fresh.stderr).toContain(`${sha}: ${line}`);

      git(['commit', '--amend', '--allow-empty', '-m', 'fix: z'], clean);
      expect(git(push, clean).status).toBe(0);
      git(['checkout', 'main'], clean);
    });

    it('names the rewrite when the clone lacks the remote commit', () => {
      const push = ['push', '--force', 'origin', 'HEAD:feat/stale'];
      git(['checkout', '-b', 'feat/stale', 'origin/main'], clean);
      commit(clean, 'stale.txt');
      expect(git(push, clean).status).toBe(0);
      const mate = clone(bare, 'teammate');
      git(['checkout', 'feat/stale'], mate);
      commit(mate, 'newer.txt');
      expect(git(['push', 'origin', 'HEAD:feat/stale'], mate).status).toBe(0);
      const newer = git(['rev-parse', 'feat/stale'], bare).stdout;

      commit(clean, 'mine.txt');
      const refused = git(push, clean);
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('feat/stale: is not a fast-forward');
      expect(refused.stderr).not.toContain('the guard failed');
      expect(git(['rev-parse', 'feat/stale'], bare).stdout).toBe(newer);

      ttr([
        ...['git', 'guard', 'allow-once', '--kind', 'push'],
        ...['--repo', 'tutur3u/platform', '--ref', 'feat/stale'],
        ...['--reason', 'test', '--approved-by', 'USER'],
      ]);
      const allowed = git(push, clean);
      expect(allowed.stderr).toContain('allowed once by override');
      expect(allowed.status).toBe(0);
      git(['checkout', 'main'], clean);
    });

    it('asks for a fetch when old commits cannot be told from new', () => {
      const bareOnly = join(root, 'no-remote-branches');
      git(['init', '-b', 'main', bareOnly], root);
      git(['remote', 'add', 'origin', bare], bareOnly);
      commit(bareOnly, 'x.txt');
      const push = git(['push', 'origin', 'HEAD:feat/unknown'], bareOnly);
      expect(push.status).not.toBe(0);
      expect(push.stderr).toContain('run git fetch');
    });

    it('takes release and rollback tags and refuses others', () => {
      const tag = (name: string) =>
        git(['push', 'origin', `HEAD:refs/tags/${name}`], clean);
      expect(tag('release/roadmap/0aa4517e5008').status).toBe(0);
      expect(tag('wave1-baseline/finance').status).toBe(0);
      const refused = tag('my-backup');
      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain('my-backup: is a tag that no release');
      expect(
        ttr([
          ...['git', 'guard', 'allow-once', '--kind', 'push'],
          ...['--repo', 'tutur3u/platform', '--ref', 'my-backup'],
          ...['--reason', 'test', '--approved-by', 'USER'],
        ]).status
      ).toBe(0);
      expect(tag('my-backup').status).toBe(0);
      expect(
        git(['push', 'origin', ':refs/tags/my-backup'], clean).status
      ).toBe(0);
    });

    it('refuses while the guard is broken, with one logged exception', () => {
      const hook = join(guardHome, 'hooks', 'pre-push');
      const working = readFileSync(hook, 'utf8');
      const before = main();
      const push = () => git(['push', 'origin', 'HEAD:feat/broken'], clean);
      git(['branch', 'production', 'main'], bare);
      const once = join(guardHome, 'allow-when-broken-push');
      for (const [entryLine, problem] of [
        [`entry='${join(root, 'gone.js')}'`, 'is missing'],
        [`entry='${join(root, 'gitconfig')}'`, 'the guard failed'],
      ] as const) {
        writeFileSync(hook, working.replace(/^entry=.*$/mu, entryLine));
        const refused = push();
        expect(refused.status).not.toBe(0);
        expect(refused.stderr).toContain(problem);
        expect(refused.stderr).toContain(once);
        writeFileSync(once, 'USER: "test" exception\n');
        for (const closed of [
          ['+HEAD:main'],
          [':main'],
          ['+HEAD:production'],
          [':production'],
          ['HEAD:feat/broken', '+HEAD:main'],
          ['+HEAD^{/seed|a b}:refs/heads/main'],
        ]) {
          const push = git(['push', 'origin', ...closed], clean);
          expect(push.status).not.toBe(0);
          expect(push.stderr).toContain('Pushes to main and production wait');
          expect(push.stderr).not.toContain(once);
        }
        // Git drops an update it rejects itself, so nothing is left to allow.
        const behind = git(['push', 'origin', 'HEAD:main'], clean);
        expect(behind.stderr).toContain('non-fast-forward');
        expect(existsSync(once)).toBe(true);
        expect(remoteHas(bare, 'production')).toBe(true);
        expect(push().status).toBe(0);
        expect(log().at(-1)).toMatchObject({
          event: 'override-consumed',
          code: 'guard-failed',
          repo: 'tutur3u/platform',
          ref: 'refs/heads/feat/broken',
          reason: 'USER: test exception ',
        });
        commit(clean, `${problem.length}.txt`);
        expect(push().status).not.toBe(0);
      }
      writeFileSync(hook, working);
      expect(main()).toBe(before);
      expect(push().status).toBe(0);
    });

    it.each([
      ['--delete', ['--delete', 'origin', 'main']],
      ['an empty source', ['origin', ':main']],
      ['the full ref', ['origin', ':refs/heads/main']],
    ])('refuses deleting main through %s', (_name, args) => {
      const push = git(['push', ...args], clean);
      expect(push.status).not.toBe(0);
      expect(push.stderr).toContain('would delete a protected branch');
      expect(push.stderr).not.toContain('allow-once');
      expect(remoteHas(bare, 'main')).toBe(true);
    });
  });

  it('leaves unguarded repositories alone', () => {
    const elsewhere = clone(other, 'elsewhere');
    commit(elsewhere, 'x.txt');
    const push = git(['push', 'origin', 'HEAD:anything/new'], elsewhere);
    expect(push.status).toBe(0);
    expect(remoteHas(other, 'anything/new')).toBe(true);
  });

  it('reports state in status --json', () => {
    const status = ttr(['git', 'guard', 'status', '--json', '--repo', work]);
    expect(status.status).toBe(0);
    const value = JSON.parse(status.stdout);
    expect(value).toMatchObject({
      landingVersion: 1,
      enabled: true,
      machine: 'test-box',
      hook: { installed: true, current: true, globalActive: true },
    });
    expect(value.repos[0]).toMatchObject({ guarded: true });
    expect(value.lastRefusals.length).toBeGreaterThan(0);
    expect(value.config.allowBranches).toEqual(['guard-allowed/*']);
    expect(value.agents).toEqual([
      { path: join(root, '.claude', 'settings.json'), denied: true },
    ]);
  });

  it('uninstall restores the previous hooksPath', () => {
    const result = ttr(['git', 'guard', 'uninstall']);
    expect(result.status).toBe(0);
    expect(
      JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'))
    ).toEqual({ theme: 'dark' });
    expect(git(['config', 'core.hooksPath'], work).stdout.trim()).toBe(
      '.githooks'
    );
    expect(
      git(['config', '--global', '--get', 'core.hooksPath'], root).status
    ).not.toBe(0);
    expect(execFileSync('ls', [guardHome], { encoding: 'utf8' })).not.toContain(
      'hooks'
    );
  });
});
