import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TuturuuuUserClient } from '../platform';
import { runQaCommand } from './qa-users';

const RUN = 'abcd1234';
const OTHER_RUN = 'efgh5678';
const USER = '11111111-2222-4333-8444-555555555555';
const OTHER_USER = '11111111-2222-4333-8444-777777777777';
const WORKSPACE = '11111111-2222-4333-8444-666666666666';
const OTHER_WORKSPACE = '11111111-2222-4333-8444-888888888888';

const SECRET_DETAIL = `token qa-secret-token for qa+${RUN}-1@tuturuuu.com ${USER}`;

function row(userId: string, runId: string, runWorkspaceId: string | null) {
  return {
    userId,
    email: `qa+${runId}-1@tuturuuu.com`,
    runId,
    ordinal: 1,
    staff: true,
    tier: 'PRO',
    state: 'active',
    purpose: 'meet-rehearsal',
    operatorUserId: USER,
    expiresAt: '2026-12-01T01:00:00Z',
    runWorkspaceId,
    createdAt: '2026-12-01T00:00:00Z',
    deletedAt: null,
  };
}

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'qa-cleanup-workspace-'));
  vi.stubEnv('TUTURUUU_QA_HOME', join(directory, 'qa'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  await rm(directory, { force: true, recursive: true });
});

/**
 * Serves the QA list endpoint with `before` rows until cleanup runs and with
 * `after` rows from then on, as the server does once a run workspace delete is
 * recorded.
 */
function fixture({
  before = [row(USER, RUN, WORKSPACE)],
  after = [row(USER, RUN, null)],
  deleted = [USER],
  preListFails = false,
}: {
  before?: ReturnType<typeof row>[];
  after?: ReturnType<typeof row>[];
  deleted?: string[];
  preListFails?: boolean;
} = {}) {
  let cleaned = false;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/cleanup')) {
      cleaned = true;
      return Response.json({
        fenced: false,
        deleted,
        pending: [],
        skipped: [],
      });
    }
    if (preListFails && !cleaned)
      return Response.json({ error: SECRET_DETAIL }, { status: 400 });
    const run = url.searchParams.get('run');
    const rows = (cleaned ? after : before).filter(
      (user) => !run || user.runId === run
    );
    return Response.json({ users: rows });
  });
  const client = new TuturuuuUserClient({
    accessToken: 'fixture',
    baseUrl: 'https://tuturuuu.com',
    fetch,
  });
  const out: string[] = [];
  const deps = {
    secrets: { storePasswords: vi.fn(), removeUser: vi.fn() },
    keychain: false,
    write: (text: string) => out.push(text),
    now: () => Date.parse('2026-12-01T00:00:00Z'),
  };
  const run = (positionals: string[], flags: object, json = true) =>
    runQaCommand({ client, positionals, json, flags: { ...flags } }, deps);
  return { run, out, fetch };
}

describe('QA cleanup run workspace read-back', () => {
  it('reports workspaceDeleted true when the read-back shows the run workspace gone', async () => {
    const { run, out } = fixture();
    await run(['users', 'cleanup'], { run: RUN });
    expect(JSON.parse(out[0]!)).toMatchObject({
      deleted: [USER],
      workspaceDeleted: true,
      runWorkspaces: [{ runId: RUN, workspaceId: WORKSPACE, deleted: true }],
    });
  });

  it('reports workspaceDeleted false when the read-back still lists the run workspace', async () => {
    const { run, out } = fixture({ after: [row(USER, RUN, WORKSPACE)] });
    await run(['users', 'cleanup'], { run: RUN });
    expect(JSON.parse(out[0]!)).toMatchObject({
      workspaceDeleted: false,
      runWorkspaces: [{ runId: RUN, workspaceId: WORKSPACE, deleted: false }],
    });
  });

  it('does not count an empty read-back as a deleted workspace', async () => {
    const { run, out } = fixture({ after: [] });
    await run(['users', 'cleanup'], { run: RUN });
    expect(JSON.parse(out[0]!)).toMatchObject({ workspaceDeleted: false });
  });

  it('reports workspaceDeleted null and skips the read-back for a run without a workspace', async () => {
    const { run, out, fetch } = fixture({ before: [row(USER, RUN, null)] });
    await run(['users', 'cleanup'], { run: RUN }, false);
    expect(out[0]).toBe('Deleted 1, pending 0, skipped 0, no run workspace.\n');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('names the confirmed deletion in the human summary', async () => {
    const { run, out } = fixture();
    await run(['users', 'cleanup'], { run: RUN }, false);
    expect(out[0]).toBe(
      'Deleted 1, pending 0, skipped 0, run workspace deleted.\n'
    );
  });

  it('reads back only the runs of targeted users during --expired cleanup', async () => {
    const { run, out, fetch } = fixture({
      before: [
        row(USER, RUN, WORKSPACE),
        row(OTHER_USER, OTHER_RUN, OTHER_WORKSPACE),
      ],
      after: [
        row(USER, RUN, null),
        row(OTHER_USER, OTHER_RUN, OTHER_WORKSPACE),
      ],
    });
    await run(['users', 'cleanup'], { expired: true });
    expect(JSON.parse(out[0]!)).toMatchObject({
      workspaceDeleted: true,
      runWorkspaces: [{ runId: RUN, workspaceId: WORKSPACE, deleted: true }],
    });
    expect(
      fetch.mock.calls.some(([url]) => String(url).includes(OTHER_RUN))
    ).toBe(false);
  });

  it.each([
    ['users cleanup', ['users', 'cleanup'], { run: RUN }],
    ['Meet cleanup', ['cleanup'], { product: 'meet', run: RUN }],
  ])(
    'still runs %s and reports workspaceDeleted null when the pre-cleanup list fails',
    async (_, positionals, flags) => {
      const { run, out, fetch } = fixture({ preListFails: true });
      await run(positionals, flags);
      const cleanups = fetch.mock.calls.filter(([url]) =>
        String(url).endsWith('/cleanup')
      );
      expect(cleanups).toHaveLength(1);
      const report = JSON.parse(out[0]!);
      const users = report.users ?? report;
      expect(users).toMatchObject({
        deleted: [USER],
        workspaceDeleted: null,
        runWorkspaces: [],
        workspaceNote: 'pre-cleanup read-back failed',
      });
      if (report.product) expect(report.workspaceDeleted).toBeNull();
      expect(out[0]).not.toContain('qa-secret-token');
      expect(out[0]).not.toContain('@tuturuuu.com');
    }
  );

  it('names the failed pre-cleanup read-back in the human summary', async () => {
    const { run, out } = fixture({ preListFails: true });
    await run(['users', 'cleanup'], { run: RUN }, false);
    expect(out[0]).toBe(
      'Deleted 1, pending 0, skipped 0, pre-cleanup read-back failed.\n'
    );
  });

  it('reports workspaceDeleted in the Meet cleanup summary', async () => {
    const { run, out } = fixture();
    await run(['cleanup'], { product: 'meet', run: RUN });
    expect(JSON.parse(out[0]!)).toMatchObject({
      product: 'meet',
      workspaceDeleted: true,
      users: { deleted: [USER], workspaceDeleted: true },
    });
  });
});
