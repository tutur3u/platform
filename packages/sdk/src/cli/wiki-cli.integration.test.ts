import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createWikiCliHarness,
  type WikiCliHarness,
} from './__tests__/wiki-cli-test-fixtures';

let cli: WikiCliHarness;

beforeEach(async () => {
  cli = await createWikiCliHarness();
});

afterEach(async () => {
  await cli.close();
});

describe('ttr wiki CLI integration over HTTP', () => {
  it.each([
    { label: 'no args', args: [] as string[] },
    { label: '--help', args: ['--help'] },
    { label: 'help', args: ['help'] },
  ])(
    'prints help for $label without issuing any HTTP request',
    async ({ args }) => {
      const result = await cli.invoke(...args);
      expect(result.exitCode).toBe(0);
      expect(result.stderr).toBe('');
      expect(result.stdout).toContain('Tuturuuu Wiki');
      expect(result.stdout).toContain('ttr wiki <command> [options]');
      for (const cmd of [
        'spaces',
        'pages <space>',
        'get <space> <path>',
        'put <space> <path>',
        'create-space <slug>',
        'import <space> <dir>',
        'export <space> <out-dir>',
      ]) {
        expect(result.stdout).toContain(cmd);
      }
      expect(cli.recorded).toHaveLength(0);
    }
  );

  it('lists spaces with default, overridden and personal fallback workspaces', async () => {
    const spacesPayload = {
      spaces: [
        {
          id: 's1',
          slug: 'handbook',
          title: 'Handbook',
          visibility: 'workspace',
        },
      ],
    };
    cli.setHandler(() => ({ json: spacesPayload }));

    const def = await cli.invoke('spaces', '--json');
    expect(def.exitCode).toBe(0);
    expect(JSON.parse(def.stdout)).toEqual(spacesPayload);

    const overridden = await cli.invoke('spaces', '--ws', 'ws-alt');
    expect(overridden.exitCode).toBe(0);
    expect(overridden.stdout).toContain('handbook');

    await cli.writeConfig({
      baseUrl: cli.serverUrl,
      session: { accessToken: 'cli-access-token', refreshToken: 'r' },
    });
    const personal = await cli.invoke('spaces', '--json');
    expect(personal.exitCode).toBe(0);

    expect(
      cli.recorded.map((req) => ({
        method: req.method,
        pathname: req.pathname,
        authorization: req.authorization,
      }))
    ).toEqual([
      {
        method: 'GET',
        pathname: '/api/v1/workspaces/ws-default/wiki/spaces',
        authorization: 'Bearer cli-access-token',
      },
      {
        method: 'GET',
        pathname: '/api/v1/workspaces/ws-alt/wiki/spaces',
        authorization: 'Bearer cli-access-token',
      },
      {
        method: 'GET',
        pathname: '/api/v1/workspaces/personal/wiki/spaces',
        authorization: 'Bearer cli-access-token',
      },
    ]);
  });

  it('lists pages and fetches a page as JSON or raw Markdown', async () => {
    const pagesPayload = {
      pages: [{ id: 'p1', path: 'ops/runbook', title: 'Runbook', revision: 2 }],
    };
    const pageDetail = {
      id: 'p1',
      space_slug: 'handbook',
      path: 'ops/runbook',
      title: 'Runbook',
      body: '# Runbook\n\nCheck metrics.\n',
      revision: 2,
    };
    cli.setHandler((req) => {
      if (req.pathname.endsWith('/pages')) return { json: pagesPayload };
      if (req.query.format === 'md') {
        return {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
          text: '# Runbook\n\nCheck metrics.\n',
        };
      }
      return { json: pageDetail };
    });

    const list = await cli.invoke('pages', 'handbook', '--json');
    expect(list.exitCode).toBe(0);
    expect(JSON.parse(list.stdout)).toEqual(pagesPayload);

    const getJson = await cli.invoke(
      'get',
      'handbook',
      'ops/runbook',
      '--json'
    );
    expect(getJson.exitCode).toBe(0);
    expect(JSON.parse(getJson.stdout)).toEqual(pageDetail);

    const getMd = await cli.invoke('get', 'handbook', 'ops/runbook', '--md');
    expect(getMd.exitCode).toBe(0);
    expect(getMd.stdout).toBe('# Runbook\n\nCheck metrics.\n');
    expect(getMd.stderr).toBe('');

    expect(
      cli.recorded.map((req) => [req.method, req.pathname, req.query])
    ).toEqual([
      ['GET', '/api/v1/workspaces/ws-default/wiki/spaces/handbook/pages', {}],
      [
        'GET',
        '/api/v1/workspaces/ws-default/wiki/spaces/handbook/page',
        { path: 'ops/runbook' },
      ],
      [
        'GET',
        '/api/v1/workspaces/ws-default/wiki/spaces/handbook/page',
        { path: 'ops/runbook', format: 'md' },
      ],
    ]);
  });

  it('creates a space and puts a page with frontmatter, overrides and conflict status', async () => {
    const file = join(cli.root, 'runbook.md');
    await writeFile(
      file,
      '---\ntitle: Frontmatter Title\nicon: book\nposition: 4\n---\n# Body\n'
    );
    const spaceRes = {
      space: {
        id: 's2',
        slug: 'ops',
        title: 'Operations',
        visibility: 'restricted',
      },
    };
    const putCreated = {
      path: 'deploy/checklist',
      status: 'created',
      page_id: 'p-new',
      revision: 1,
    };
    const putConflict = {
      path: 'deploy/checklist',
      status: 'conflict',
      page_id: 'p-new',
      revision: 2,
    };
    let putCount = 0;
    cli.setHandler((req) => {
      if (req.method === 'POST' && req.pathname.endsWith('/spaces'))
        return { status: 201, json: spaceRes };
      putCount += 1;
      if (putCount === 1) return { status: 201, json: putCreated };
      if (putCount === 2) {
        return {
          status: 200,
          json: { ...putCreated, status: 'updated', revision: 2 },
        };
      }
      return { status: 409, json: putConflict };
    });

    const createdSpace = await cli.invoke(
      'create-space',
      'ops',
      '--title',
      'Operations',
      '--visibility',
      'restricted',
      '--json'
    );
    expect(createdSpace.exitCode).toBe(0);
    expect(JSON.parse(createdSpace.stdout)).toEqual(spaceRes);
    expect(cli.recorded[0]?.jsonBody).toEqual({
      slug: 'ops',
      title: 'Operations',
      description: '',
      visibility: 'restricted',
    });

    const firstPut = await cli.invoke(
      'put',
      'ops',
      'deploy/checklist',
      '--file',
      file,
      '--create-parents',
      '--message',
      'Initial checklist',
      '--json'
    );
    expect(firstPut.exitCode).toBe(0);
    expect(JSON.parse(firstPut.stdout)).toEqual(putCreated);
    expect(cli.recorded[1]?.jsonBody).toEqual({
      path: 'deploy/checklist',
      title: 'Frontmatter Title',
      body: '# Body\n',
      icon: 'book',
      position: 4,
      create_parents: true,
      message: 'Initial checklist',
      protection: { overwrite: false, unarchive: false },
    });

    const overridePut = await cli.invoke(
      'put',
      'ops',
      'deploy/checklist',
      '--file',
      file,
      '--title',
      'CLI Override',
      '--json'
    );
    expect(overridePut.exitCode).toBe(0);
    expect(cli.recorded[2]?.jsonBody).toMatchObject({
      title: 'CLI Override',
      create_parents: false,
    });

    const conflictPut = await cli.invoke(
      'put',
      'ops',
      'deploy/checklist',
      '--file',
      file,
      '--json'
    );
    expect(conflictPut.exitCode).toBe(1);
    expect(JSON.parse(conflictPut.stdout)).toEqual(putConflict);
    expect(conflictPut.stderr).toBe('');
  });

  it('rejects invalid arguments, empty imports, missing files and HTTP errors', async () => {
    const emptyDir = join(cli.root, 'empty');
    await mkdir(emptyDir);

    const cases: { args: string[]; code: number; match: string }[] = [
      { args: ['unknown'], code: 1, match: 'Choose a Wiki command' },
      { args: ['spaces', 'extra'], code: 1, match: 'Usage: ttr wiki spaces' },
      { args: ['pages'], code: 1, match: 'Usage: ttr wiki pages <space>' },
      { args: ['get', 'handbook'], code: 1, match: 'Usage: ttr wiki get' },
      { args: ['pages', 'BAD_SLUG'], code: 1, match: 'Invalid' },
      {
        args: ['get', 'handbook', '../secret'],
        code: 1,
        match: 'canonical wiki path',
      },
      {
        args: ['put', 'handbook', 'a', '--file'],
        code: 2,
        match: 'Pass a value to --file.',
      },
      {
        args: ['put', 'handbook', 'a', '--file='],
        code: 1,
        match: '--file requires a value',
      },
      {
        args: ['get', 'handbook', 'a', '--md=true'],
        code: 1,
        match: '--md does not take a value',
      },
      { args: ['spaces', '--bogus'], code: 2, match: 'Unknown flag "--bogus"' },
      {
        args: ['put', 'handbook', 'a', '--file', join(cli.root, 'missing.md')],
        code: 1,
        match: 'ENOENT',
      },
      { args: ['import', 'handbook', emptyDir], code: 1, match: '' },
    ];
    for (const testCase of cases) {
      const result = await cli.invoke(...testCase.args);
      expect(result.exitCode, testCase.args.join(' ')).toBe(testCase.code);
      expect(result.stderr.length, testCase.args.join(' ')).toBeGreaterThan(0);
      if (testCase.match) expect(result.stderr).toContain(testCase.match);
    }
    expect(cli.recorded).toHaveLength(0);

    for (const [status, message, expectedStderr] of [
      [401, 'Authentication required', 'CLI session refresh failed: 401'],
      [403, 'Permission denied', 'Permission denied'],
      [404, 'Space not found', 'Space not found'],
      [500, 'Internal error', 'Internal error'],
    ] as const) {
      cli.setHandler(() => ({ status, json: { message } }));
      const res = await cli.invoke(
        'pages',
        'handbook',
        '--workspace',
        'ws-err'
      );
      expect(res.exitCode).toBe(1);
      expect(res.stdout).toBe('');
      expect(res.stderr).toContain(expectedStderr);
    }
  });
});
