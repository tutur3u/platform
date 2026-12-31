// @vitest-environment node
import { InternalApiError } from '@tuturuuu/internal-api';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  getPermissions: vi.fn(),
  resolveAuthenticatedSessionUser: vi.fn(),
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));
vi.mock('@/lib/app-session-user', () => ({
  resolveAuthenticatedSessionUser: mocks.resolveAuthenticatedSessionUser,
}));

import { resolveTaskBoardEntrypoint } from './task-board-entrypoint';

const requestHeaders = new Headers({ cookie: 'session=1' });
const calls: string[] = [];
let listing: Response;
let preferred: string | null;
let boards: { id: string }[];
let filters: unknown[][];

interface BoardQuery {
  eq(...args: unknown[]): BoardQuery;
  is(...args: unknown[]): BoardQuery;
  order(): BoardQuery;
  then(done: (value: unknown) => unknown): Promise<unknown>;
}

/** Refuses every write, so a passing test also proves that none happened. */
function readOnlyAdmin() {
  const chain: BoardQuery = {
    eq: (...args: unknown[]) => (filters.push(['eq', ...args]), chain),
    is: (...args: unknown[]) => (filters.push(['is', ...args]), chain),
    order: () => chain,
    // oxlint-disable-next-line unicorn/no-thenable -- the client's builder is one
    then: (done) => Promise.resolve({ data: boards, error: null }).then(done),
  };
  return { from: () => ({ select: () => chain }) };
}

function open() {
  return resolveTaskBoardEntrypoint(
    'ws-1',
    {
      baseUrl: 'https://tasks.example.test',
      fetch: async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        return url.includes('/configs/')
          ? Response.json({ value: preferred })
          : listing.clone();
      },
    },
    { locale: 'en', requestHeaders }
  );
}

describe('entry for a member who may not manage boards', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    calls.length = 0;
    filters = [];
    preferred = null;
    boards = [{ id: 'board-1' }, { id: 'board-2' }];
    listing = Response.json(
      { code: 'TASK_BOARD_LISTING_REFUSED', error: 'refused' },
      { status: 403 }
    );
    mocks.resolveAuthenticatedSessionUser.mockResolvedValue({
      authError: null,
      supabase: {},
      user: { id: 'member' },
    });
    mocks.getPermissions.mockResolvedValue({ containsPermission: () => false });
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.createAdminClient.mockResolvedValue(readOnlyAdmin());
  });

  it('opens the first active board of this workspace and creates none', async () => {
    await expect(open()).resolves.toBe('board-1');
    expect(filters).toEqual([
      ['eq', 'ws_id', 'ws-1'],
      ['is', 'archived_at', null],
      ['is', 'deleted_at', null],
    ]);
    expect(calls.every((call) => call.startsWith('GET '))).toBe(true);
  });

  it('opens the preferred board only while it is active here', async () => {
    preferred = 'board-2';
    await expect(open()).resolves.toBe('board-2');
    preferred = 'board-elsewhere';
    await expect(open()).resolves.toBe('board-1');
  });

  it('answers with no board when there is none to view', async () => {
    boards = [];
    await expect(open()).resolves.toBeNull();
  });

  it('refuses somebody who is no member before reading a board', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: false });
    await expect(open()).rejects.toMatchObject({ status: 403 });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['may manage boards', { containsPermission: () => true }],
    ['has unknown permissions', null],
  ])('keeps the refusal for a member who %s', async (_label, permissions) => {
    mocks.getPermissions.mockResolvedValue(permissions);
    await expect(open()).rejects.toBeInstanceOf(InternalApiError);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['missing second step', { code: 'MFA_REQUIRED', error: 'refused' }, 403],
    ['suspended account', { error: 'refused' }, 403],
    ['failed listing', { error: 'down' }, 503],
  ])('keeps the answer for a %s', async (_label, body, status) => {
    listing = Response.json(body, { status });
    await expect(open()).rejects.toMatchObject({ status });
    expect(mocks.resolveAuthenticatedSessionUser).not.toHaveBeenCalled();
  });
});
