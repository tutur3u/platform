import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWikiCli } from './wiki';

const baseUrl = 'https://wiki-cli.example.test';
const workspace = 'workspace-fixture';
const rootPath = `/api/v1/workspaces/${workspace}/wiki/spaces/handbook`;
const transport = vi.fn<typeof fetch>();
const originalArgv = process.argv;
const originalExitCode = process.exitCode;
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ttr-wiki-entry-'));
  const config = join(root, 'config.json');
  await writeFile(
    config,
    JSON.stringify({
      baseUrl,
      currentWorkspaceId: workspace,
      session: {
        accessToken: 'fixture-access',
        refreshToken: 'fixture-refresh',
      },
    })
  );
  vi.stubEnv('TUTURUUU_CONFIG', config);
  vi.stubGlobal('fetch', transport);
  transport.mockReset().mockRejectedValue(new Error('Unexpected HTTP request'));
  process.exitCode = 0;
});

afterEach(async () => {
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  await rm(root, { recursive: true, force: true });
});

function run(...argv: string[]) {
  return runWikiCli([...argv, '--no-update-check']);
}

async function runFailingCommand(
  exitCode: number,
  group: string,
  ...argv: string[]
) {
  await import('./commands');
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  process.argv = ['bun', 'index.ts', group, ...argv, '--no-update-check'];
  await import('./index');
  await vi.waitFor(() => expect(process.exitCode).toBe(exitCode));
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).toHaveBeenCalledTimes(1);
  return String(stderr.mock.calls[0]?.[0]);
}

function runFailingEntry(exitCode: number, ...argv: string[]) {
  return runFailingCommand(exitCode, 'wiki', ...argv);
}

async function sourceDirectory() {
  const dir = join(root, 'source');
  await mkdir(dir);
  await writeFile(join(dir, 'intro.md'), '# Introduction\n');
  return dir;
}

describe('ttr wiki HTTP and filesystem integration', () => {
  it.each([
    [
      '--workspace 00000000-0000-0000-0000-000000000000',
      'Whitespace',
      '--workspace',
    ],
    ['--workspce', 'Unknown flag', '--workspce'],
  ])('rejects %s before sending a request', async (flag, reason, name) => {
    const error = await runFailingEntry(2, 'list-spaces', flag);
    expect(error).toContain(reason);
    expect(error).toContain(`"${name}"`);
    expect(error).not.toContain('00000000-0000-0000-0000-000000000000');
    expect(error).toContain('Did you mean --workspace?');
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ['--section', '-----BEGIN PRIVATE KEY-----\nfixture material'],
    ['--section', '--fixture-key-material'],
    ['--json-payload', '--fixture-key-material'],
  ])(
    'redacts an option-like value for %s at the CLI entry point',
    async (flag, value) => {
      const error = await runFailingCommand(
        2,
        'external',
        'upskii',
        'settings',
        'update',
        flag,
        value,
        '--env',
        'staging',
        '--yes'
      );
      expect(error).toContain(flag);
      expect(error).not.toContain(value.split('\n')[0]);
      expect(error).not.toContain('fixture material');
      expect(transport).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['spaced', ['--env', 'fixture-environment-material'], false],
    ['inline', ['--env=fixture-environment-material', '--json'], true],
    ['empty', ['--env='], false],
    ['missing', ['--env'], false],
    ['inherited property', ['--env=constructor', '--json'], true],
  ])(
    'refuses a %s invalid environment before any request',
    async (_form, args, json) => {
      const error = await runFailingCommand(
        1,
        'external',
        'upskii',
        'settings',
        'update',
        '--section',
        'display',
        '--json-payload',
        '{"hideVersionBadge":true}',
        '--yes',
        '--no-color',
        ...args
      );
      const message =
        'Invalid --env. Expected one of: prod, staging, sandbox, local.';
      if (json) {
        expect(JSON.parse(error)).toEqual({
          ok: false,
          error: { code: 'INVALID_ENV', message },
        });
      } else {
        expect(error).toBe(`error: ${message}\ncode: INVALID_ENV\n`);
      }
      expect(transport).not.toHaveBeenCalled();
    }
  );

  it('validates the environment on the Upskii help entry point', async () => {
    const error = await runFailingCommand(
      1,
      'external',
      'upskii',
      '--env=fixture-environment-material',
      '--json'
    );
    expect(JSON.parse(error)).toMatchObject({ error: { code: 'INVALID_ENV' } });
    expect(error).not.toContain('fixture-environment-material');
    expect(transport).not.toHaveBeenCalled();
  });

  it('exports a paginated handbook and imports it with paths, front matter and body intact', async () => {
    const out = join(root, 'export');
    const parent =
      '---\ntitle: Operations\nslug: ops\nparent: ""\n---\n# Operations\n';
    const child =
      '---\ntitle: Kịch bản\nslug: runbook\nparent: ops\nposition: 7\nicon: book\n---\n# On call\n\nStep one.\n';
    const imported = {
      dry_run: false,
      pages: [
        { status: 'created', path: 'ops', page_id: 'one', revision: 1 },
        { status: 'created', path: 'ops/runbook', page_id: 'two', revision: 1 },
      ],
    };
    transport
      .mockResolvedValueOnce(
        Response.json({
          files: [{ name: 'ops.md', content: parent }],
          next_cursor: 'ops',
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          files: [{ name: 'ops/runbook.md', content: child }],
          next_cursor: null,
        })
      )
      .mockResolvedValueOnce(Response.json(imported));
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

    await run('export', 'handbook', out, '--json');
    await expect(readFile(join(out, 'ops.md'), 'utf8')).resolves.toBe(parent);
    await expect(readFile(join(out, 'ops/runbook.md'), 'utf8')).resolves.toBe(
      child
    );
    await run(
      'import',
      'handbook',
      out,
      '--apply',
      '--workspace',
      'destination',
      '--json'
    );

    expect(
      stdout.mock.calls.map(([chunk]) => JSON.parse(String(chunk)))
    ).toEqual([{ directory: out, files: 2 }, imported]);
    expect(process.exitCode).toBe(0);
    expect(
      transport.mock.calls.map(([url, init]) => ({
        url: String(url),
        method: init?.method ?? 'GET',
        auth: new Headers(init?.headers).get('Authorization'),
      }))
    ).toEqual([
      {
        url: `${baseUrl}${rootPath}/export?format=json`,
        method: 'GET',
        auth: 'Bearer fixture-access',
      },
      {
        url: `${baseUrl}${rootPath}/export?format=json&cursor=ops`,
        method: 'GET',
        auth: 'Bearer fixture-access',
      },
      {
        url: `${baseUrl}/api/v1/workspaces/destination/wiki/spaces/handbook/import`,
        method: 'POST',
        auth: 'Bearer fixture-access',
      },
    ]);
    expect(JSON.parse(String(transport.mock.calls[2]?.[1]?.body))).toEqual({
      dry_run: false,
      protection: { overwrite: false, unarchive: false },
      pages: [
        {
          path: 'ops',
          title: 'Operations',
          body: '# Operations\n',
          create_parents: true,
        },
        {
          path: 'ops/runbook',
          title: 'Kịch bản',
          body: '# On call\n\nStep one.\n',
          position: 7,
          icon: 'book',
          create_parents: true,
        },
      ],
    });
  });

  it.each([false, true])(
    'reports a per-page import conflict with apply=%s',
    async (apply) => {
      const dir = await sourceDirectory();
      transport.mockResolvedValueOnce(
        Response.json({
          dry_run: !apply,
          pages: [
            { status: 'conflict', path: 'intro', page_id: 'one', revision: 2 },
          ],
        })
      );
      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

      await run('import', 'handbook', dir, ...(apply ? ['--apply'] : []));

      expect(
        JSON.parse(String(transport.mock.calls[0]?.[1]?.body))
      ).toMatchObject({
        dry_run: !apply,
      });
      expect(stdout.mock.calls.map(([chunk]) => chunk).join('')).toBe(
        `${apply ? 'Import' : 'Dry run'}\nconflict\tintro\n`
      );
      expect(process.exitCode).toBe(apply ? 1 : 0);
    }
  );

  it.each([
    ['conflict', 409],
    ['parent_missing', 422],
  ])(
    'prints the structured put result and exits 1 on %s',
    async (status, code) => {
      const dir = await sourceDirectory();
      const result = { status, path: 'intro', page_id: 'one', revision: 2 };
      transport.mockResolvedValueOnce(Response.json(result, { status: code }));
      const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);

      await run(
        'put',
        'handbook',
        'intro',
        '--file',
        join(dir, 'intro.md'),
        '--json'
      );

      expect(process.exitCode).toBe(1);
      expect(stdout).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual(result);
      expect(transport).toHaveBeenCalledWith(
        `${baseUrl}${rootPath}/pages`,
        expect.objectContaining({ method: 'PUT' })
      );
    }
  );

  it.each([403, 404])(
    'prints the workspace request target on HTTP %i',
    async (status) => {
      transport.mockResolvedValueOnce(
        Response.json({ message: 'Wiki space unavailable' }, { status })
      );
      await expect(
        runFailingEntry(
          1,
          'get',
          'handbook',
          'ops/runbook',
          '--md',
          '--workspace=destination'
        )
      ).resolves.toBe(
        `Wiki space unavailable (base URL: ${baseUrl}, workspaceId: destination)\n`
      );
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport).toHaveBeenCalledWith(
        `${baseUrl}/api/v1/workspaces/destination/wiki/spaces/handbook/page?path=ops%2Frunbook&format=md`,
        expect.any(Object)
      );
    }
  );

  it('prints the Tasks API base URL for a workspace board error', async () => {
    const configPath = join(root, 'config.json');
    const config = JSON.parse(await readFile(configPath, 'utf8'));
    const tasksBaseUrl = 'https://tasks-cli.example.test';
    await writeFile(configPath, JSON.stringify({ ...config, tasksBaseUrl }));
    transport.mockResolvedValueOnce(
      Response.json({ message: 'Boards unavailable' }, { status: 403 })
    );
    await expect(runFailingCommand(1, 'boards', 'list')).resolves.toBe(
      `Boards unavailable (base URL: ${tasksBaseUrl}, workspaceId: ${workspace})\n`
    );
  });

  it('exits 1 and leaves the destination untouched if a response has an invalid file path', async () => {
    const out = join(root, 'export');
    transport.mockResolvedValueOnce(
      Response.json({
        files: [
          { name: 'normal.md', content: 'A valid page' },
          { name: '../outside.md', content: 'An invalid page path' },
        ],
        next_cursor: null,
      })
    );

    await expect(runFailingEntry(1, 'export', 'handbook', out)).resolves.toBe(
      'Invalid file in the Wiki export\n'
    );
    await expect(readFile(join(root, 'outside.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(readFile(join(out, 'normal.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('refuses a symlinked output subdirectory without touching the target', async () => {
    const out = join(root, 'export');
    const outside = join(root, 'outside');
    await mkdir(out);
    await mkdir(outside);
    await symlink(outside, join(out, 'ops'), 'dir');
    transport.mockResolvedValueOnce(
      Response.json({
        files: [{ name: 'ops/runbook.md', content: '# On call' }],
        next_cursor: null,
      })
    );

    await expect(runFailingEntry(1, 'export', 'handbook', out)).resolves.toBe(
      `Expected a directory at ${join(out, 'ops')}\n`
    );
    await expect(readFile(join(outside, 'runbook.md'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
