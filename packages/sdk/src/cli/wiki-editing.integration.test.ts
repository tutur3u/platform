import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createWikiCliHarness,
  type WikiCliHarness,
} from './__tests__/wiki-cli-test-fixtures';

let cli: WikiCliHarness;

beforeEach(async () => {
  vi.stubEnv('TUTURUUU_DISABLE_UPDATE_CHECK', '1');
  cli = await createWikiCliHarness();
});

afterEach(async () => {
  await cli.close();
});

it('searches a space and reads revision history and Markdown with caller credentials', async () => {
  const hits = [
    { space_slug: 'handbook', path: 'ops/runbook', title: 'Runbook' },
  ];
  const revision = { revision: 4, body_md: '# Earlier version\n' };
  cli.setHandler(({ pathname }) => {
    if (pathname.endsWith('/search')) return { json: { hits } };
    if (pathname.endsWith('/revisions'))
      return { json: { revisions: [revision] } };
    return { json: { revision } };
  });

  const search = await cli.invoke(
    'search',
    'on call',
    '--space',
    'handbook',
    '--limit',
    '8',
    '--json'
  );
  expect(search.exitCode).toBe(0);
  expect(JSON.parse(search.stdout)).toEqual({ hits });
  const history = await cli.invoke(
    'history',
    'handbook',
    'ops/runbook',
    '--json'
  );
  expect(history.exitCode).toBe(0);
  expect(JSON.parse(history.stdout)).toEqual({ revisions: [revision] });
  const detail = await cli.invoke(
    'revision',
    'handbook',
    'ops/runbook',
    '4',
    '--md'
  );
  expect(detail.exitCode).toBe(0);
  expect(detail.stdout).toBe(revision.body_md);

  const root = '/api/v1/workspaces/ws-default/wiki';
  expect(
    cli.recorded.map(({ pathname, query, method, authorization }) => ({
      pathname,
      query,
      method,
      authorization,
    }))
  ).toEqual([
    {
      pathname: `${root}/search`,
      query: { q: 'on call', space: 'handbook', limit: '8' },
      method: 'GET',
      authorization: 'Bearer cli-access-token',
    },
    ...['revisions', 'revisions/4'].map((last) => ({
      pathname: `${root}/spaces/handbook/page/${last}`,
      query: { path: 'ops/runbook' },
      method: 'GET',
      authorization: 'Bearer cli-access-token',
    })),
  ]);
});

const targetId = 'd9dabae2-d044-4632-90bf-5886a452cdfe';

it('requires --yes and submits the observed page identity and revision', async () => {
  for (const argv of [
    ['move', 'handbook', 'ops/runbook', 'ops/renamed'],
    ['restore', 'handbook', 'ops/runbook', '4'],
  ]) {
    const result = await cli.invoke(...argv);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--yes');
  }
  expect(cli.recorded).toHaveLength(0);

  cli.setHandler(({ method, pathname }) => {
    if (method === 'GET')
      return { json: { id: targetId, path: 'ops/runbook', revision: 9 } };
    if (pathname.endsWith('/move'))
      return { json: { status: 'moved', path: 'ops/renamed' } };
    return {
      status: 409,
      json: {
        status: 'conflict',
        path: 'ops/runbook',
        revision: 10,
        page_id: 'existing',
      },
    };
  });
  const moved = await cli.invoke(
    'move',
    'handbook',
    'ops/runbook',
    'ops/renamed',
    '--yes',
    '--json'
  );
  expect(moved.exitCode).toBe(0);
  expect(JSON.parse(moved.stdout)).toEqual({
    status: 'moved',
    path: 'ops/renamed',
  });
  const restored = await cli.invoke(
    'restore',
    'handbook',
    'ops/runbook',
    '4',
    '--yes',
    '--json'
  );
  expect(restored.exitCode).toBe(1);
  expect(JSON.parse(restored.stdout)).toMatchObject({ status: 'conflict' });
  expect(cli.recorded[1]?.jsonBody).toEqual({
    to_path: 'ops/renamed',
    expected_page_id: targetId,
    base_revision: 9,
  });
  expect(cli.recorded[3]?.jsonBody).toEqual({
    revision: 4,
    expected_page_id: targetId,
    base_revision: 9,
    require_live: true,
  });
});

it('previews every archive page across cursors and only mutates with --yes', async () => {
  cli.setHandler(({ method, query }) => {
    if (method === 'POST') return { json: { archived: 3 } };
    if (!query.cursor)
      return {
        json: { paths: ['ops', 'ops/runbook'], next_cursor: 'ops/runbook' },
      };
    return { json: { paths: ['ops/runbook/reference'], next_cursor: null } };
  });

  const preview = await cli.invoke('archive', 'handbook', 'ops', '--json');
  expect(preview.exitCode).toBe(1);
  expect(JSON.parse(preview.stdout)).toEqual({
    paths: ['ops', 'ops/runbook', 'ops/runbook/reference'],
    requires_confirmation: true,
  });
  expect(cli.recorded.map(({ method, query }) => ({ method, query }))).toEqual([
    { method: 'GET', query: { archive_path: 'ops' } },
    { method: 'GET', query: { archive_path: 'ops', cursor: 'ops/runbook' } },
  ]);
  const archive = await cli.invoke(
    'archive',
    'handbook',
    'ops',
    '--yes',
    '--json'
  );
  expect(archive.exitCode).toBe(0);
  expect(JSON.parse(archive.stdout)).toEqual({ archived: 3 });
  expect(cli.recorded.at(-1)).toMatchObject({
    method: 'POST',
    query: { path: 'ops' },
  });
});

it('fails in preview mode when the server has no archive preview support', async () => {
  cli.setHandler(() => ({ json: { pages: [{ path: 'ops' }] } }));
  const result = await cli.invoke('archive', 'handbook', 'ops');
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('server must support Wiki archive previews');
  expect(cli.recorded).toHaveLength(1);
  expect(cli.recorded[0]).toMatchObject({
    method: 'GET',
    query: { archive_path: 'ops' },
  });
});

it.each([
  ['move', 'ops/renamed'],
  ['restore', '4'],
])(
  'fails closed when an old server rejects the page identity for %s',
  async (action, target) => {
    cli.setHandler(({ method }) =>
      method === 'GET'
        ? { json: { id: targetId, path: 'ops/runbook', revision: 9 } }
        : {
            status: 400,
            json: { message: 'Unrecognized key: "expected_page_id"' },
          }
    );
    const result = await cli.invoke(
      action,
      'handbook',
      'ops/runbook',
      target,
      '--yes'
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Upgrade the server');
    expect(cli.recorded).toHaveLength(2);
    expect(cli.recorded[1]?.jsonBody).toMatchObject({
      expected_page_id: targetId,
    });
  }
);

it('prints the reason when the move is refused', async () => {
  cli.setHandler(({ method }) =>
    method === 'GET'
      ? { json: { id: targetId, path: 'ops/runbook', revision: 9 } }
      : {
          status: 409,
          json: {
            status: 'path_taken',
            path: 'ops/runbook',
            message: 'Wiki move refused (path_taken)',
          },
        }
  );
  const result = await cli.invoke(
    'move',
    'handbook',
    'ops/runbook',
    'ops/renamed',
    '--yes'
  );
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('path_taken');
});

it('archives directly with --yes on a server without preview support', async () => {
  cli.setHandler(({ method }) =>
    method === 'POST'
      ? { json: { archived: 1 } }
      : { status: 400, json: { message: 'Preview unavailable' } }
  );
  const result = await cli.invoke(
    'archive',
    'handbook',
    'ops',
    '--yes',
    '--json'
  );
  expect(result.exitCode).toBe(0);
  expect(cli.recorded.map(({ method }) => method)).toEqual(['POST']);
  expect(JSON.parse(result.stdout)).toEqual({ archived: 1 });
});
