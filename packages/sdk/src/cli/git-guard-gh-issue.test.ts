import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readsGraphqlFromStdin } from './git-guard-gh';
import { checkGhIssue } from './git-guard-gh-issue';
import { createOverride } from './git-guard-log';
import { firstOnPath } from './git-guard-status';

const bun = firstOnPath('bun');
const suite = bun ? describe : describe.skip;
const entry = resolve(__dirname, 'index.ts');
const here = ['tutur3u/platform'];
const mutation =
  'mutation{createIssue(input:{repositoryId:"x"}){clientMutationId}}';

describe('checkGhIssue', () => {
  let home = '';
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'ttr-gh-issue-unit-'));
    writeFileSync(
      join(home, 'config.json'),
      JSON.stringify({ enabled: true, machine: 'unit-box' })
    );
    writeFileSync(join(home, 'body.json'), JSON.stringify({ query: mutation }));
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  const check = (
    argv: string[],
    remotes: string[] = [],
    env = {},
    stdin?: string
  ) => checkGhIssue({ argv, home, remotes, env, stdin, stderr: () => {} });

  it.each([
    ['issue create', ['issue', 'create', '-t', 'x'], here],
    ['its alias', ['issue', 'new'], here],
    ['-R apart', ['issue', 'create', '-R', 'Tutur3u/Platform'], []],
    ['-R joined', ['issue', 'create', '-Rupskii/platform'], here],
    [
      '--repo= with a host',
      ['issue', 'create', '--repo=github.com/tutur3u/platform'],
      [],
    ],
    [
      '-R before the subcommand',
      ['issue', '-R', 'tutur3u/platform', 'create'],
      [],
    ],
    [
      'a flag before the subcommand',
      ['issue', '-b', 'text', '--title', 'x', 'create'],
      here,
    ],
    ['a body that says --help', ['issue', 'create', '-b', '--help'], here],
    ['REST', ['api', 'repos/tutur3u/platform/issues', '-f', 'title=x'], []],
    [
      'REST by address',
      [
        'api',
        '-X',
        'POST',
        'https://api.github.com/repos/tutur3u/platform/issues',
      ],
      [],
    ],
    [
      'REST by address with a port',
      [
        'api',
        '-X',
        'POST',
        'https://API.github.com:443/repos/tutur3u/platform/issues/',
      ],
      [],
    ],
    [
      'GraphQL by address',
      ['api', 'https://api.github.com/graphql', '-f', `query=${mutation}`],
      [],
    ],
    [
      'REST with placeholders',
      ['api', 'repos/{owner}/{repo}/issues', '-f', 'title=x'],
      here,
    ],
    ['REST by id', ['api', 'repositories/42/issues', '-f', 'title=x'], []],
    [
      'GraphQL',
      ['api', 'graphql', '-f', `query=${mutation}`],
      ['someone/else'],
    ],
  ])('refuses %s', async (_name, argv, remotes) => {
    expect(await check(argv, remotes)).toMatch(/^(tutur3u|upskii)\/platform$/u);
  });

  it('refuses GraphQL from a file and from stdin', async () => {
    const file = join(home, 'body.json');
    expect(await check(['api', 'graphql', '--input', file])).not.toBeNull();
    expect(
      await check(['api', 'graphql', '-F', `query=@${file}`])
    ).not.toBeNull();
    const stdin = ['api', 'graphql', '--input', '-'];
    expect(readsGraphqlFromStdin(stdin)).toBe(true);
    for (const path of ['/dev/stdin', '/dev/fd/0'])
      for (const rest of [
        ['--input', path],
        ['-F', `query=@${path}`],
      ])
        expect(readsGraphqlFromStdin(['api', 'graphql', ...rest])).toBe(true);
    expect(readsGraphqlFromStdin(['api', 'graphql', '--input', file])).toBe(
      false
    );
    expect(await check(stdin, [], {}, mutation)).not.toBeNull();
    expect(await check(stdin, here, {}, 'query{viewer{login}}')).toBeNull();
  });

  it.each([
    ['another repository', ['issue', 'create', '-R', 'someone/else']],
    ['reading', ['issue', 'list']],
    ['commenting', ['issue', 'comment', '5', '-b', 'create']],
    ['closing', ['issue', 'close', '5']],
    [
      'a REST comment',
      ['api', 'repos/tutur3u/platform/issues/5/comments', '-f', 'body=x'],
    ],
    [
      'another host',
      [
        'api',
        '-X',
        'POST',
        'https://api.github.com@example.org/repos/tutur3u/platform/issues',
      ],
    ],
    ['REST reading', ['api', 'repos/tutur3u/platform/issues']],
    ['help', ['issue', 'create', '--help']],
    ['a pull request', ['pr', 'create']],
  ])('allows %s', async (_name, argv) => {
    expect(await check(argv, here)).toBeNull();
  });

  it('follows GH_REPO', async () => {
    expect(
      await check(['issue', 'create'], [], { GH_REPO: 'upskii/platform' })
    ).toBe('upskii/platform');
    expect(
      await check(['issue', 'create'], here, { GH_REPO: 'someone/else' })
    ).toBeNull();
  });

  it('accepts one issue override once, and no other kind', async () => {
    const approve = (kind: 'pr' | 'issue') =>
      createOverride(
        {
          kind,
          repo: 'tutur3u/platform',
          reason: 'test',
          approvedBy: 'USER',
          machine: 'unit-box',
        },
        home
      );
    await approve('pr');
    expect(await check(['issue', 'create'], here)).toBe('tutur3u/platform');
    await approve('issue');
    expect(await check(['issue', 'create'], here)).toBeNull();
    expect(await check(['issue', 'create'], here)).toBe('tutur3u/platform');
    expect(readFileSync(join(home, 'log.jsonl'), 'utf8')).toContain(
      '"kind":"issue"'
    );
  });
});

suite('gh shim and issues (installed)', { timeout: 60_000 }, () => {
  let root = '';
  let env: NodeJS.ProcessEnv = {};
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'ttr-gh-issue-'));
    const fake = join(root, 'fake-bin');
    mkdirSync(fake);
    writeFileSync(
      join(fake, 'gh'),
      '#!/bin/sh\necho "REAL GH $*"\ncase "$*" in *"--input -"* | *"--input /dev/stdin"*) cat ;; esac\n'
    );
    chmodSync(join(fake, 'gh'), 0o755);
    writeFileSync(join(root, 'gitconfig'), '');
    const guardHome = join(root, 'guard');
    env = {
      PATH: `${join(guardHome, 'bin')}:${fake}:${process.env.PATH}`,
      HOME: root,
      GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      TTR_GIT_GUARD_HOME: guardHome,
      TTR_RESOURCES_HOME: join(root, 'resources'),
      TUTURUUU_CONFIG: join(root, 'ttr-config.json'),
    };
    spawnSync('git', ['init', '-b', 'main', root], { env });
    expect(ttr(['install', '--shell', 'none']).status).toBe(0);
  }, 60_000);
  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });
  const ttr = (args: string[]) =>
    spawnSync(bun!, [entry, 'git', 'guard', ...args], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
  const gh = (args: string[], input?: string) =>
    spawnSync('gh', args, { cwd: root, env, encoding: 'utf8', input });
  const create = ['issue', 'create', '-R', 'tutur3u/platform', '-t', 'x'];

  it('blocks an issue, allows it once with an override, then blocks again', () => {
    const refused = gh(create);
    expect(refused).toMatchObject({ status: 1, stdout: '' });
    expect(refused.stderr).toContain('ttr tasks create');
    const once = ttr([
      'allow-once',
      '--kind',
      'issue',
      '--repo',
      'tutur3u/platform',
      '--reason',
      'test',
      '--approved-by',
      'USER',
    ]);
    expect(once.status).toBe(0);
    expect(gh(create).stdout).toBe(`REAL GH ${create.join(' ')}\n`);
    expect(gh(create)).toMatchObject({ status: 1, stdout: '' });
  });

  it('passes reading and a checked GraphQL request on unchanged', () => {
    expect(gh(['issue', 'view', '5']).stdout).toBe('REAL GH issue view 5\n');
    const args = ['api', 'graphql', '--input', '-'];
    const query = '{"query":"query{viewer{login}}"}';
    expect(gh(args, query).stdout).toBe(`REAL GH ${args.join(' ')}\n${query}`);
    const device = ['api', 'graphql', '--input', '/dev/stdin'];
    expect(gh(device, query).stdout).toBe(
      `REAL GH ${device.join(' ')}\n${query}`
    );
    expect(gh(args, JSON.stringify({ query: mutation }))).toMatchObject({
      status: 1,
      stdout: '',
    });
  });
});
