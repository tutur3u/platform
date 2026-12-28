import { spawnSync } from 'node:child_process';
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
import { checkGhInvocation } from './git-guard-gh';
import { createOverride } from './git-guard-log';
import { firstOnPath } from './git-guard-status';

const bun = firstOnPath('bun');
const suite = bun ? describe : describe.skip;
const entry = resolve(__dirname, 'index.ts');

describe('checkGhInvocation', () => {
  let home = '';
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'ttr-gh-guard-unit-'));
    writeFileSync(
      join(home, 'config.json'),
      JSON.stringify({ enabled: true, machine: 'unit-box' })
    );
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  const check = (argv: string[], remotes: string[], env = {}) =>
    checkGhInvocation({ argv, home, remotes, env, stderr: () => {} });

  it('refuses gh pr create for a guarded working-directory remote', async () => {
    expect(await check(['pr', 'create'], ['upskii/platform'])).toBe(
      'upskii/platform'
    );
  });

  it('honours an explicit unguarded --repo and GH_REPO', async () => {
    expect(
      await check(['pr', 'create', '-R', 'someone/else'], ['upskii/platform'])
    ).toBeNull();
    expect(
      await check(['pr', 'create'], [], { GH_REPO: 'upskii/platform' })
    ).toBe('upskii/platform');
  });

  it('allows PR creation where main takes pull requests', async () => {
    const graphql = [
      'api',
      'graphql',
      '-f',
      'query=mutation{createPullRequest(input:{}){}}',
    ];
    const rest = ['api', '-X', 'POST', 'repos/tutur3u/platform/pulls'];
    const flag = ['pr', 'create', '-R', 'tutur3u/platform'];
    expect(await check(['pr', 'create'], ['tutur3u/platform'])).toBeNull();
    // GraphQL names a repository id, so the clone cannot vouch for the target.
    expect(await check(graphql, ['tutur3u/platform'])).toBe('tutur3u/platform');
    expect(await check(graphql, [], { GH_REPO: 'tutur3u/platform' })).toBe(
      'tutur3u/platform'
    );
    expect(await check(graphql, ['upskii/platform'])).toBe('upskii/platform');
    expect(await check(rest, ['upskii/platform'])).toBeNull();
    expect(await check(flag, ['upskii/platform'])).toBeNull();
    // A clone with both remotes stays refused until the repo is named.
    expect(
      await check(['pr', 'create'], ['tutur3u/platform', 'upskii/platform'])
    ).toBe('upskii/platform');
  });

  it('refuses deleting main or production through gh api', async () => {
    const remove = (path: string, remotes: string[] = [], env = {}) =>
      check(['api', '-X', 'DELETE', path], remotes, env);
    const repo = 'tutur3u/platform';
    for (const path of [
      'repos/tutur3u/platform/git/refs/heads/main',
      '/repos/Tutur3u/Platform/git/refs/heads/production',
      'repos/tutur3u/platform/git/refs/heads%2Fmain',
      'https://api.github.com/repos/tutur3u/platform/git/refs/heads/main',
    ])
      expect(await remove(path)).toBe(repo);
    expect(
      await check(
        ['api', '--method=delete', `repos/${repo}/git/refs/heads/main`],
        []
      )
    ).toBe(repo);
    const placeholder = 'repos/{owner}/{repo}/git/refs/heads/main';
    expect(await remove(placeholder, [repo])).toBe(repo);
    expect(await remove(placeholder, [], { GH_REPO: repo })).toBe(repo);
    expect(
      await remove('repos/{owner}/{repo}/git/refs/heads/{branch}', [repo])
    ).toBe(repo);

    for (const path of [
      'repos/tutur3u/platform/git/refs/heads/feat/main',
      'repos/tutur3u/platform/git/refs/heads/mainline',
      'repos/tutur3u/platform/git/refs/tags/main',
      'repos/upskii/platform/git/refs/heads/main',
    ])
      expect(await remove(path, [repo])).toBeNull();

    // A numeric id decides alone, whatever clone or GH_REPO the call runs in.
    const byId = (id: number) => `repositories/${id}/git/refs/heads/main`;
    const upskii = 'upskii/platform';
    for (const [remotes, env] of [
      [[], {}],
      [[repo], {}],
      [[upskii], {}],
      [[], { GH_REPO: upskii }],
      [[], { GH_REPO: repo }],
    ] as [string[], object][]) {
      expect(await remove(byId(536896722), remotes, env)).toBe(repo);
      expect(await remove(byId(1231045458), remotes, env)).toBeNull();
      expect(await remove(byId(1), remotes, env)).toBeNull();
    }
    expect(
      await check(['api', `repos/${repo}/git/refs/heads/main`], [repo])
    ).toBeNull();
  });

  it('reads the host and path of a full gh api address', async () => {
    const repo = 'tutur3u/platform';
    const ref = `repos/${repo}/git/refs/heads/main`;
    const remove = (address: string) =>
      check(['api', '-X', 'DELETE', address], []);
    for (const address of [
      ref,
      `/${ref}?x=1`,
      `https://api.github.com/${ref}`,
      `https://api.github.com:443/${ref}`,
      `https://api.github.com:8443/${ref}`,
      `http://api.github.com/${ref}`,
      `HTTPS://API.GitHub.com/${ref}`,
      `https://api.github.com./${ref}`,
      `https://name@api.github.com/${ref}`,
      `https://name:word@api.github.com:443/${ref}/`,
      `https://api.github.com//${ref}#x`,
      `https://api.github.com/repos/a/../tutur3u/platform/git/refs/heads/main`,
    ])
      expect(await remove(address), address).toBe(repo);
    // Other hosts never reach the guarded repository.
    for (const address of [
      `https://api.github.com.example.org/${ref}`,
      `https://api.github.com@example.org/${ref}`,
      `https://example.org/api.github.com/${ref}`,
    ])
      expect(await remove(address), address).toBeNull();
    expect(
      await remove(`https://api.github.com:443/repos/${repo}/git/refs/heads/x`)
    ).toBeNull();
  });

  it('refuses a writing gh api call with an unreadable address', async () => {
    for (const address of [
      'https://',
      'https://api.github.com:port/repos/a/b/pulls',
      'https://example.org\\@api.github.com/repos/a/b/pulls',
      'https://api.github.com/repos/a/b/pulls/%zz',
    ]) {
      for (const method of ['DELETE', 'POST', 'PATCH'])
        expect(await check(['api', '-X', method, address], []), address).toBe(
          'unknown'
        );
      expect(await check(['api', address], []), address).toBeNull();
    }
  });

  it('keeps ordinary writes with a space in the path open', async () => {
    const label = 'repos/tutur3u/platform/labels/good first issue';
    expect(await check(['api', '-X', 'DELETE', label], [])).toBeNull();
    const colon = 'repos/tutur3u/platform/labels/area:web';
    expect(await check(['api', '-X', 'DELETE', colon], [])).toBeNull();
  });

  it('reads full addresses for PR creation as well', async () => {
    const post = (address: string, ...rest: string[]) =>
      check(['api', '-X', 'POST', address, ...rest], []);
    const pulls = 'repos/upskii/platform/pulls';
    for (const address of [
      pulls,
      `https://api.github.com/${pulls}`,
      `https://api.github.com:443/${pulls}/`,
    ])
      expect(await post(address), address).toBe('upskii/platform');
    expect(await post(`https://example.org/${pulls}`)).toBeNull();
    expect(
      await post('https://api.github.com/repos/tutur3u/platform/pulls')
    ).toBeNull();
    const query = 'query=mutation{createPullRequest(input:{}){}}';
    for (const address of ['/graphql', 'https://api.github.com:443/graphql'])
      expect(await post(address, '-f', query), address).toBe('unknown');
  });

  it('reads the repository of a REST pull request like gh does', async () => {
    const post = (path: string, remotes: string[] = []) =>
      check(['api', '-X', 'POST', path], remotes);
    const upskii = 'upskii/platform';
    for (const path of [
      'repos/{owner}/{repo}/pulls',
      'repos/:owner/:repo/pulls',
      'repos/upskii/{repo}/pulls',
    ])
      expect(await post(path, [upskii]), path).toBe(upskii);
    expect(await post('repositories/1231045458/pulls')).toBe(upskii);
    expect(await post('repositories/536896722/pulls')).toBeNull();
    expect(await post('repositories/1/pulls', [upskii])).toBeNull();
    const flagFirst = ['pr', '--title', 'x', 'create'];
    expect(await check(flagFirst, [upskii])).toBe(upskii);
  });

  it('reads a GraphQL pull request from a file and from stdin', async () => {
    const query = 'mutation{createPullRequest(input:{}){}}';
    const file = join(home, 'pull.graphql');
    writeFileSync(file, query);
    const run = (argv: string[], stdin?: string) =>
      checkGhInvocation({
        argv: ['api', 'graphql', ...argv],
        stdin,
        home,
        remotes: ['upskii/platform'],
        env: {},
        stderr: () => {},
      });
    expect(await run(['-F', `query=@${file}`])).toBe('upskii/platform');
    expect(await run(['--input', file])).toBe('upskii/platform');
    expect(await run(['--input', '-'], query)).toBe('upskii/platform');
    expect(await run(['-F', 'query=@/dev/stdin'], query)).toBe(
      'upskii/platform'
    );
    expect(await run(['--input', '-'], 'query{viewer{login}}')).toBeNull();
  });

  it('refuses GraphQL PR creation when the repository is unknown', async () => {
    expect(
      await check(
        [
          'api',
          'graphql',
          '-f',
          'query=mutation{createPullRequest(input:{}){}}',
        ],
        []
      )
    ).toBe('unknown');
  });

  it('a pr override is single-use and expires', async () => {
    await createOverride(
      {
        kind: 'pr',
        repo: 'upskii/platform',
        reason: 'release-please exception',
        approvedBy: 'USER',
        machine: 'unit-box',
      },
      home
    );
    await createOverride(
      {
        kind: 'pr',
        repo: 'upskii/platform',
        reason: 'expired',
        approvedBy: 'USER',
        machine: 'unit-box',
        ttlMinutes: 1,
        now: new Date(Date.now() - 120_000),
      },
      home
    );
    expect(await check(['pr', 'create'], ['upskii/platform'])).toBeNull();
    expect(await check(['pr', 'create'], ['upskii/platform'])).toBe(
      'upskii/platform'
    );
    const events = readFileSync(join(home, 'log.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(
      events.filter((event) => event.event === 'override-consumed')
    ).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ event: 'refused', kind: 'pr' });
  });

  it('requires a reason and an approver for every override', async () => {
    await expect(
      createOverride(
        { kind: 'pr', repo: 'a/b', approvedBy: 'USER', machine: 'm' },
        home
      )
    ).rejects.toThrow('--reason');
    await expect(
      createOverride(
        {
          kind: 'push',
          repo: 'a/b',
          reason: 'x',
          approvedBy: 'U',
          machine: 'm',
        },
        home
      )
    ).rejects.toThrow('exact --ref');
  });
});

suite('gh shim (installed)', { timeout: 60_000 }, () => {
  let root = '';
  let env: NodeJS.ProcessEnv = {};
  let work = '';

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'ttr-gh-guard-'));
    const fake = join(root, 'fake-bin');
    mkdirSync(fake);
    writeFileSync(join(fake, 'gh'), '#!/bin/sh\necho "REAL GH $*"\n');
    chmodSync(join(fake, 'gh'), 0o755);
    const gitconfig = join(root, 'gitconfig');
    writeFileSync(gitconfig, '');
    const guardHome = join(root, 'guard');
    env = {
      PATH: `${join(guardHome, 'bin')}:${fake}:${process.env.PATH}`,
      HOME: root,
      GIT_CONFIG_GLOBAL: gitconfig,
      GIT_CONFIG_NOSYSTEM: '1',
      TTR_GIT_GUARD_HOME: guardHome,
      TTR_RESOURCES_HOME: join(root, 'resources'),
      TUTURUUU_CONFIG: join(root, 'ttr-config.json'),
    };
    work = join(root, 'work');
    spawnSync('git', ['init', '-b', 'main', work], { env });
    spawnSync(
      'git',
      ['remote', 'add', 'origin', 'https://github.com/upskii/platform.git'],
      { cwd: work, env }
    );
    const install = spawnSync(
      bun!,
      [entry, 'git', 'guard', 'install', '--repo', work, '--shell', 'none'],
      { cwd: work, env, encoding: 'utf8' }
    );
    expect(install.status).toBe(0);
  }, 60_000);

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const gh = (args: string[]) =>
    spawnSync('gh', args, { cwd: work, env, encoding: 'utf8' });

  it('passes ordinary commands straight to the real gh', () => {
    const result = gh(['auth', 'status']);
    expect(result.stdout).toBe('REAL GH auth status\n');
    expect(gh(['pr', 'list']).stdout).toBe('REAL GH pr list\n');
  });

  it('refuses gh pr create and REST pull creation on a guarded repo', () => {
    const create = gh(['pr', 'create', '--fill']);
    expect(create.status).toBe(1);
    expect(create.stdout).toBe('');
    expect(create.stderr).toContain('pull request creation (pr create)');
    const api = gh(['api', '-X', 'POST', 'repos/upskii/platform/pulls']);
    expect(api.status).toBe(1);
    expect(api.stdout).toBe('');
  });

  it('intercepts status commands and preserves write arguments', () => {
    expect(gh(['run', 'watch', '42', '--compact'])).toMatchObject({
      stdout: '',
      status: 2,
      stderr: expect.stringContaining('ttr ci wait'),
    });
    expect(gh(['run', 'ls', '--invalid'])).toMatchObject({
      stdout: '',
      status: 2,
    });
    expect(gh(['run', 'view', '--invalid'])).toMatchObject({
      stdout: '',
      status: 2,
    });
    expect(
      gh([
        'api',
        'repos/upskii/platform/actions/runs',
        '-H',
        'Authorization: synthetic',
      ])
    ).toMatchObject({ stdout: '', status: 2 });
    const write = [
      'api',
      '-iXPOST',
      'repos/upskii/platform/actions/runs/42/rerun',
    ];
    expect(gh(write).stdout).toBe(`REAL GH ${write.join(' ')}\n`);
    expect(gh(['api', '-iXPOST', 'repos/upskii/platform/pulls']).status).toBe(
      1
    );
  });

  it('lets PR creation through where main takes pull requests', () => {
    expect(gh(['pr', 'create', '-R', 'tutur3u/platform']).stdout).toBe(
      'REAL GH pr create -R tutur3u/platform\n'
    );
  });

  it('lets an unguarded repo through', () => {
    expect(gh(['pr', 'create', '-R', 'someone/else']).stdout).toBe(
      'REAL GH pr create -R someone/else\n'
    );
  });

  it('has its own logged exception while ttr is missing', () => {
    const guardHome = join(root, 'guard');
    const shim = join(guardHome, 'bin', 'gh');
    const working = readFileSync(shim, 'utf8');
    const forPush = join(guardHome, 'allow-when-broken-push');
    const forGh = join(guardHome, 'allow-when-broken-gh');
    writeFileSync(
      shim,
      working.replace(/^entry=.*$/mu, `entry='${join(root, 'gone.js')}'`)
    );
    writeFileSync(forPush, 'USER: push\n');
    const secret = ['-H', 'Authorization: synthetic'];
    const read = ['api', 'repos/Upskii/platform/pulls', ...secret];
    const refused = gh(read);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(forGh);
    expect(existsSync(forPush)).toBe(true);
    const last = () =>
      readFileSync(join(guardHome, 'log.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .at(-1)!;
    for (const [args, command] of [
      [read, 'api repos/Upskii/platform/pulls'],
      [['api', 'https://u:synthetic@api.github.com/x'], 'api'],
      [['pr', 'create', '--fill'], 'pr create'],
    ] as const) {
      writeFileSync(forGh, 'USER: test\n');
      expect(gh([...args]).stdout).toBe(`REAL GH ${args.join(' ')}\n`);
      expect(JSON.parse(last())).toMatchObject({
        event: 'override-consumed',
        code: 'guard-failed',
        repo: 'upskii/platform',
        command,
      });
      expect(last()).not.toContain('synthetic');
      expect(gh([...args]).status).toBe(1);
    }
    rmSync(forPush);
    writeFileSync(shim, working);
  });

  it('reports the shim as active in status', () => {
    const status = spawnSync(
      bun!,
      [entry, 'git', 'guard', 'status', '--json'],
      { cwd: work, env, encoding: 'utf8' }
    );
    expect(JSON.parse(status.stdout).gh).toMatchObject({
      shimInstalled: true,
      active: true,
    });
  });
});
