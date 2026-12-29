import { describe, expect, it } from 'vitest';
import {
  defaultGitGuardConfig,
  globMatch,
  normalizeGitGuardConfig,
  repoSlugFromRemote,
} from './git-guard-config';
import { classifyGh } from './git-guard-gh';
import {
  evaluatePush,
  parsePrePushInput,
  type PushUpdate,
  refusalMessage,
} from './git-guard-policy';

const Z = '0'.repeat(40);
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const config = { ...defaultGitGuardConfig('test-box') };
const ancestor = (older: string, newer: string) => older === A && newer === B;
const update = (
  remoteRef: string,
  localSha: string,
  remoteSha: string
): PushUpdate => ({ localRef: 'refs/heads/x', localSha, remoteRef, remoteSha });
const decide = (u: PushUpdate, overrides = {}) =>
  evaluatePush({ ...config, ...overrides }, [u], ancestor)[0]!;

describe('repoSlugFromRemote', () => {
  it.each([
    ['https://github.com/tutur3u/platform.git', 'tutur3u/platform'],
    ['https://github.com/Tutur3u/Platform', 'tutur3u/platform'],
    ['git@github.com:upskii/platform.git', 'upskii/platform'],
    ['ssh://git@github.com/tutur3u/platform.git/', 'tutur3u/platform'],
    [
      'https://x-access-token:secret@github.com/tutur3u/platform.git',
      'tutur3u/platform',
    ],
    ['/srv/mirrors/tutur3u/platform.git', 'tutur3u/platform'],
    ['tutur3u/platform', 'tutur3u/platform'],
  ])('%s -> %s', (url, slug) => {
    expect(repoSlugFromRemote(url)).toBe(slug);
  });

  it('never returns credentials and rejects bare names', () => {
    expect(
      repoSlugFromRemote('https://user:secret@github.com/tutur3u/platform')
    ).not.toContain('secret');
    expect(repoSlugFromRemote('origin')).toBeNull();
    expect(repoSlugFromRemote(undefined)).toBeNull();
  });
});

describe('config', () => {
  it('treats a missing or malformed config as disabled', () => {
    expect(normalizeGitGuardConfig(null).enabled).toBe(false);
    expect(normalizeGitGuardConfig({ enabled: 'yes' }).enabled).toBe(false);
  });

  it('defaults to both platform repos with existing branches refused', () => {
    const value = normalizeGitGuardConfig({ enabled: true });
    expect(value.repos).toEqual(['tutur3u/platform', 'upskii/platform']);
    expect(value.existingBranches).toBe('refuse');
    // A config written before this setting existed gets the default as well.
    expect(value.pullRequestRepos).toEqual(['tutur3u/platform']);
    expect(
      normalizeGitGuardConfig({ enabled: true, pullRequestRepos: [] })
        .pullRequestRepos
    ).toEqual([]);
  });

  it('matches allowlist globs exactly', () => {
    expect(globMatch('hotfix/*', 'hotfix/a/b')).toBe(true);
    expect(globMatch('hotfix/*', 'xhotfix/a')).toBe(false);
    expect(globMatch('a.b', 'aXb')).toBe(false);
  });
});

describe('parsePrePushInput', () => {
  it('reads the remote branch after a local name with spaces', () => {
    const line = `HEAD^{/a refs/heads/x} ${B} refs/heads/main ${A}\n`;
    expect(parsePrePushInput(line)).toEqual([
      {
        localRef: 'HEAD^{/a refs/heads/x}',
        localSha: B,
        remoteRef: 'refs/heads/main',
        remoteSha: A,
      },
    ]);
  });
});

describe('evaluatePush', () => {
  it('allows a new work branch without an override', () => {
    const result = decide(update('refs/heads/feat/x', A, Z));
    expect(result).toMatchObject({
      allowed: true,
      code: 'new-branch',
      overridable: false,
    });
  });

  it('allows a fast-forward of main and production', () => {
    expect(decide(update('refs/heads/main', B, A)).code).toBe('ff-allowed');
    expect(decide(update('refs/heads/production', B, A)).allowed).toBe(true);
  });

  it('refuses a non-fast-forward of main without an override path', () => {
    const result = decide(update('refs/heads/main', A, B));
    expect(result).toMatchObject({
      allowed: false,
      code: 'non-ff',
      overridable: false,
    });
  });

  it('keeps platform main closed unless the landing hook supplies evidence', () => {
    const on = (repo: string, ref: string, overrides = {}) =>
      evaluatePush(
        { ...config, ...overrides },
        [update(`refs/heads/${ref}`, B, A)],
        ancestor,
        repo
      )[0]!;
    expect(on('tutur3u/platform', 'main')).toMatchObject({
      allowed: false,
      code: 'landing-required',
      overridable: false,
    });
    expect(on('tutur3u/platform', 'production')).toMatchObject({
      allowed: false,
      code: 'no-direct-push',
      overridable: false,
    });
    // A custom list, or a wide allowlist, does not open either branch.
    for (const loose of [
      { ffOnlyBranches: [] },
      { ffOnlyBranches: [], allowBranches: ['*'], existingBranches: 'allow' },
    ]) {
      expect(on('tutur3u/platform', 'main', loose).allowed).toBe(false);
      expect(on('tutur3u/platform', 'production', loose).allowed).toBe(false);
    }
    expect(on('upskii/platform', 'production').code).toBe('ff-allowed');
    expect(on('upskii/platform', 'main').code).toBe('ff-allowed');
    expect(on('upskii/platform', 'feat/y').code).toBe('existing-branch');
    expect(on('tutur3u/platform', 'main', { pullRequestRepos: [] }).code).toBe(
      'landing-required'
    );
  });

  it('lets a branch grow but guards a rewrite with pull requests', () => {
    const on = (localSha: string, remoteSha: string) =>
      evaluatePush(
        config,
        [update('refs/heads/feat/y', localSha, remoteSha)],
        ancestor,
        'tutur3u/platform'
      )[0]!;
    expect(on(B, A)).toMatchObject({ allowed: true, code: 'existing-allowed' });
    expect(on(A, B)).toMatchObject({
      allowed: false,
      code: 'branch-rewrite',
      overridable: true,
    });
  });

  it('guards every rewrite with pull requests, whatever the lists say', () => {
    const on = (
      repo: string,
      ref: string,
      [localSha, remoteSha]: [string, string],
      overrides = {}
    ) =>
      evaluatePush(
        { ...config, ...overrides },
        [update(`refs/heads/${ref}`, localSha, remoteSha)],
        ancestor,
        repo
      )[0]!;
    const own = 'tutur3u/platform';
    const release = 'release-please--branches--main';
    const loose = { allowBranches: ['*'], existingBranches: 'allow' };
    for (const ref of ['feat/y', release])
      for (const overrides of [{}, loose]) {
        expect(on(own, ref, [A, B], overrides)).toMatchObject({
          code: 'branch-rewrite',
          overridable: true,
        });
        expect(on(own, ref, [B, A], overrides).allowed).toBe(true);
        expect(on(own, ref, [Z, A], overrides).code).toBe('delete-allowed');
      }
    for (const ref of ['main', 'production'])
      expect(on(own, ref, [Z, A], { ffOnlyBranches: [] })).toMatchObject({
        code: 'protected-delete',
        overridable: false,
      });
    expect(on(own, release, [A, Z]).code).toBe('existing-only');
    const upskii = 'upskii/platform';
    expect(on(upskii, release, [A, B]).code).toBe('existing-allowed');
    expect(on(upskii, 'feat/y', [A, B], loose).allowed).toBe(true);
  });

  it('refuses deleting or creating a protected branch', () => {
    expect(decide(update('refs/heads/main', A, Z))).toMatchObject({
      allowed: false,
      code: 'protected-create',
      overridable: false,
    });
    expect(decide(update('refs/heads/main', Z, A)).code).toBe(
      'protected-delete'
    );
    expect(decide(update('refs/heads/production', A, Z)).code).toBe(
      'protected-create'
    );
  });

  it('allows allowlisted branches, tags and other deletions', () => {
    expect(
      decide(update('refs/heads/hotfix/a', A, Z), {
        allowBranches: ['hotfix/*'],
      }).code
    ).toBe('allowlisted');
    expect(decide(update('refs/tags/v1.0.0', A, Z)).allowed).toBe(true);
    expect(decide(update('refs/heads/old', Z, A)).code).toBe('delete-allowed');
  });

  it.each([
    ['release/roadmap/0aa4517e5008', true],
    ['release/deploy-coordinator/1b7e40a7e8a9', true],
    ['wave1-baseline/finance', true],
    ['app-b2000', true],
    ['app-release-status-ios-2000', true],
    ['v1.2.3', true],
    ['tasks-ui-v0.4.1', true],
    ['desktop-v0.9.0-1a2b3c4d5e6f', true],
    ['archive/pr-12-abc', false],
    ['release/roadmap/latest', false],
    ['main', false],
    ['backup', false],
  ])('tag %s where main takes pull requests: %s', (tag, allowed) => {
    const push = (local: string, remote: string, repo: string) =>
      evaluatePush(
        config,
        [update(`refs/tags/${tag}`, local, remote)],
        ancestor,
        repo
      )[0]!;
    const decision = push(A, Z, 'tutur3u/platform');
    expect(decision.allowed).toBe(allowed);
    expect(decision.overridable).toBe(!allowed);
    // Removing an old tag and other repositories stay as they were.
    expect(push(Z, A, 'tutur3u/platform').allowed).toBe(true);
    expect(push(A, Z, 'upskii/platform').allowed).toBe(true);
  });

  it('only updates existing release-please branches', () => {
    const name = 'refs/heads/release-please--branches--main';
    expect(decide(update(name, B, A)).code).toBe('existing-allowed');
    expect(decide(update(name, A, Z)).code).toBe('existing-only');
  });

  it('refuses other existing branches unless configured to allow', () => {
    expect(decide(update('refs/heads/feat/y', B, A)).code).toBe(
      'existing-branch'
    );
    expect(
      decide(update('refs/heads/feat/y', B, A), { existingBranches: 'allow' })
        .allowed
    ).toBe(true);
  });

  it('refuses refs outside heads and tags', () => {
    expect(decide(update('refs/notes/commits', A, Z)).code).toBe(
      'non-branch-ref'
    );
  });

  it('points refusals at the direct-to-main flow', () => {
    const message = refusalMessage(
      'upskii/platform',
      [decide(update('refs/heads/feat/x', B, A))],
      'test-box'
    );
    expect(message).toContain('landing queue');
    expect(message).toContain('git push origin HEAD:main');
    expect(message).toContain('ttr git guard allow-once --kind push');
  });

  it('points refusals at pull requests where main takes them', () => {
    const message = refusalMessage(
      'tutur3u/platform',
      [decide(update('refs/heads/feat/x', B, A))],
      'test-box',
      true
    );
    expect(message).toContain('gh pr create');
    expect(message).not.toContain('HEAD:main');
    expect(message).toContain('ttr git guard allow-once --kind push');
  });
});

describe('classifyGh', () => {
  it('detects gh pr create and its alias', () => {
    expect(classifyGh(['pr', 'create', '--fill'])).toMatchObject({
      createsPr: true,
      via: 'pr create',
    });
    expect(
      classifyGh(['pr', 'new', '-R', 'tutur3u/platform', '-H', 'feat/x'])
    ).toMatchObject({
      createsPr: true,
      explicitRepo: 'tutur3u/platform',
      head: 'feat/x',
    });
  });

  it('ignores read-only gh commands', () => {
    expect(classifyGh(['pr', 'list']).createsPr).toBe(false);
    expect(classifyGh(['pr', 'view', 'create']).createsPr).toBe(false);
    expect(classifyGh(['api', 'repos/tutur3u/platform/pulls']).createsPr).toBe(
      false
    );
  });

  it('detects REST pull creation by method or fields', () => {
    expect(
      classifyGh(['api', '-X', 'POST', '/repos/Tutur3u/platform/pulls'])
    ).toMatchObject({ createsPr: true, explicitRepo: 'tutur3u/platform' });
    expect(
      classifyGh(['api', 'repos/{owner}/{repo}/pulls', '-f', 'head=x'])
    ).toMatchObject({ createsPr: true, explicitRepo: null });
    expect(
      classifyGh(['api', '--method=POST', 'repos/a/b/pulls/1/reviews'])
        .createsPr
    ).toBe(false);
  });

  it('detects GraphQL createPullRequest and gh stack submit', () => {
    expect(
      classifyGh([
        'api',
        'graphql',
        '-f',
        'query=mutation { createPullRequest(input: {}) { clientMutationId } }',
      ]).via
    ).toBe('api graphql');
    expect(classifyGh(['stack', 'submit']).createsPr).toBe(true);
  });
});
