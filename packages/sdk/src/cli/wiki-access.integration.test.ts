import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createWikiCliHarness,
  type WikiCliHarness,
} from './__tests__/wiki-cli-test-fixtures';

const canary = 'wiki-share-canary.dont-log-this';
const userId = '11111111-1111-4111-8111-111111111111';
let cli: WikiCliHarness;

beforeEach(async () => {
  vi.stubEnv('TUTURUUU_DISABLE_UPDATE_CHECK', '1');
  cli = await createWikiCliHarness();
});

afterEach(async () => {
  await cli.close();
});

async function snapshotFiles(root: string) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Promise.all(
    files.map(async (file) => ({
      path: relative(root, file),
      bytes: await readFile(file),
    }))
  );
}

it('masks the share capability in all default output, files, and command arguments', async () => {
  vi.stubEnv('DEBUG', 'ttr:*');
  vi.stubEnv('TTR_DEBUG', '1');
  const consoles = (['debug', 'log', 'info', 'warn', 'error'] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {})
  );
  const fixture = join(cli.root, 'notes');
  await mkdir(fixture);
  const seedFile = join(fixture, 'existing.txt');
  await writeFile(seedFile, 'Existing non-config fixture file');
  const entries = (await readdir(cli.root, { recursive: true })).sort();
  const files = await snapshotFiles(cli.root);
  cli.setHandler((req) =>
    req.pathname.endsWith('/share-link')
      ? { json: { has_share_link: true, share_token: canary } }
      : {
          json: {
            space: {
              slug: 'handbook',
              visibility: 'public',
              has_share_link: true,
            },
            share_token: canary,
          },
        }
  );

  const args = [
    ['share', 'status', 'handbook'],
    ['share', 'status', 'handbook', '--json'],
    ['share', 'on', 'handbook', '--replace', '--json'],
    ['share', 'off', 'handbook', '--json'],
    ['visibility', 'handbook', 'public', '--yes', '--json'],
    ['--help'],
  ];
  for (const argv of args) {
    const result = await cli.invoke(...argv);
    expect(result.exitCode).toBe(0);
    expect(`${result.stdout}${result.stderr}`).not.toContain(canary);
    if (argv[0] === 'share') expect(result.stdout).toContain('[hidden]');
  }
  cli.setHandler(() => ({
    status: 409,
    json: { message: `Share link is already ${canary}`, share_token: canary },
  }));
  const failed = await cli.invoke('share', 'on', 'handbook', '--json');
  expect(failed.exitCode).toBe(1);
  expect(failed.stderr).not.toContain('--replace');
  expect(`${failed.stdout}${failed.stderr}`).not.toContain(canary);

  expect(
    JSON.stringify(consoles.flatMap((spy) => spy.mock.calls))
  ).not.toContain(canary);
  expect(JSON.stringify([args, cli.recorded])).not.toContain(canary);
  expect((await readdir(cli.root, { recursive: true })).sort()).toEqual(
    entries
  );
  expect(await snapshotFiles(cli.root)).toEqual(files);
  expect(
    cli.recorded.every(
      ({ authorization }) => authorization === 'Bearer cli-access-token'
    )
  ).toBe(true);
});

it('only reveals the share link as a URL with --show-link and guards creation without --replace', async () => {
  cli.setHandler((req) => ({
    json:
      req.method === 'GET'
        ? { has_share_link: true, share_token: canary }
        : { space: { has_share_link: true }, share_token: canary },
  }));

  for (const action of ['on', 'status'] as const) {
    const result = await cli.invoke(
      'share',
      action,
      'handbook',
      '--show-link',
      '--json'
    );
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      has_share_link: true,
      link: `${cli.serverUrl}/wiki/s#${canary}`,
    });
  }
  expect(cli.recorded[0]?.jsonBody).toEqual({
    share_link: true,
    share_link_if_missing: true,
  });
  await cli.invoke('share', 'on', 'handbook', '--replace');
  expect(cli.recorded[2]?.jsonBody).toEqual({ share_link: true });
});

it('requires confirmation for broad visibility and uses caller credentials for member mutations', async () => {
  for (const visibility of ['authenticated', 'public']) {
    const result = await cli.invoke('visibility', 'handbook', visibility);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('--yes');
  }
  expect(cli.recorded).toHaveLength(0);

  cli.setHandler((req) => {
    switch (req.method) {
      case 'PUT':
        return { json: { member: req.jsonBody } };
      case 'DELETE':
        return { status: 204 };
      default:
        return { json: { members: [{ user_id: userId, role: 'viewer' }] } };
    }
  });
  const listed = await cli.invoke('members', 'handbook', '--json');
  expect(JSON.parse(listed.stdout)).toEqual({
    members: [{ user_id: userId, role: 'viewer' }],
  });
  const set = await cli.invoke(
    'members',
    'set',
    'handbook',
    userId,
    '--role',
    'editor',
    '--json'
  );
  expect(set.exitCode).toBe(0);
  expect(cli.recorded[1]?.jsonBody).toEqual({
    user_id: userId,
    role: 'editor',
  });
  const remove = await cli.invoke(
    'members',
    'remove',
    'handbook',
    userId,
    '--json'
  );
  expect(remove.exitCode).toBe(0);
  expect(JSON.parse(remove.stdout)).toEqual({ user_id: userId, removed: true });
  expect(
    cli.recorded.map(({ authorization, method, pathname, query }) => ({
      authorization,
      method,
      pathname,
      query,
    }))
  ).toEqual(
    ['GET', 'PUT', 'DELETE'].map((method) => ({
      authorization: 'Bearer cli-access-token',
      method,
      pathname: '/api/v1/workspaces/ws-default/wiki/spaces/handbook/members',
      query: method === 'DELETE' ? { user_id: userId } : {},
    }))
  );
});

it.each([
  {
    status: 400,
    message: 'Unrecognized key: "share_link_if_missing"',
    hint: 'Upgrade the server',
  },
  { status: 409, message: 'Wiki share link already exists', hint: '--replace' },
  {
    status: 409,
    message: 'Wiki space sharing state changed',
    hint: 'space is public',
  },
])(
  'gives a safe share-on diagnostic for $message',
  async ({ status, message, hint }) => {
    cli.setHandler(() => ({ status, json: { message, share_token: canary } }));
    const result = await cli.invoke('share', 'on', 'handbook');
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(hint);
    if (hint !== '--replace') expect(result.stderr).not.toContain('--replace');
    expect(result.stderr).not.toContain(canary);
    expect(cli.recorded).toHaveLength(1);
  }
);
