import { beforeEach, describe, expect, it, vi } from 'vitest';

type StateRow = Record<string, string | null>;

const mocks = vi.hoisted(() => ({
  exchange: vi.fn(),
  rows: [] as StateRow[],
  saveSettings: vi.fn(),
  saveToken: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('./app-credentials-store', () => ({
  getSquareOAuthAppConfig: vi.fn(async () => ({})),
}));
vi.mock('./client', () => ({
  createSquareAuthorizeUrl: vi.fn(),
  exchangeSquareOAuthCode: mocks.exchange,
  parseSquareScopes: vi.fn(() => []),
}));
vi.mock('./connection-store', () => ({
  upsertConnectionToken: mocks.saveToken,
  validateConnection: vi.fn(),
}));
vi.mock('./settings-store', () => ({
  getPrivateAdmin: async () => ({ from: () => stateTable() }),
  upsertSettings: mocks.saveSettings,
}));

interface StateQuery {
  eq(column: string, value: string): StateQuery;
  gt(column: string, value: string): StateQuery;
  is(column: string, value: null): StateQuery;
  maybeSingle(): Promise<{ data: StateRow | null; error: null }>;
  select(): StateQuery;
  update(next: StateRow): StateQuery;
}

/** Applies filters like the database: an update changes only matching rows. */
function stateTable() {
  const filters: Array<(row: StateRow) => boolean> = [];
  let values: StateRow | null = null;
  const query: StateQuery = {
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return query;
    },
    gt(column, value) {
      filters.push((row) => (row[column] ?? '') > value);
      return query;
    },
    is(column, value) {
      filters.push((row) => row[column] === value);
      return query;
    },
    async maybeSingle() {
      const row = mocks.rows.find((item) => filters.every((f) => f(item)));
      if (row && values) Object.assign(row, values);
      return { data: row ? { ...row } : null, error: null };
    },
    select: () => query,
    update(next) {
      values = next;
      return query;
    },
  };
  return query;
}

import {
  completeInventorySquareOAuthCallback,
  getInventorySquareOAuthWorkspaceId,
} from './oauth';

const callback = {
  code: 'code',
  origin: 'https://inventory.example.test',
  state: 'state',
  userId: 'starter',
  wsId: 'workspace',
};

function pendingState(overrides: StateRow = {}) {
  mocks.rows = [
    {
      consumed_at: null,
      created_by: 'starter',
      environment: 'sandbox',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      return_to: '/?square=connected',
      state: 'state',
      ws_id: 'workspace',
      ...overrides,
    },
  ];
}

describe('Square OAuth callback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pendingState();
    mocks.exchange.mockResolvedValue({ access_token: 'synthetic' });
  });

  it('connects the workspace for the person who started it', async () => {
    await expect(
      completeInventorySquareOAuthCallback(callback)
    ).resolves.toEqual({ returnTo: '/?square=connected', wsId: 'workspace' });
    expect(mocks.saveToken).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: 'starter', wsId: 'workspace' })
    );
    expect(mocks.rows[0]?.consumed_at).not.toBeNull();
  });

  it.each([
    ['another person', { userId: 'someone-else' }, {}],
    ['another workspace', { wsId: 'other-workspace' }, {}],
    ['a state without a starter', {}, { created_by: null }],
    ['an expired state', {}, { expires_at: '2020-01-01T00:00:00.000Z' }],
    ['a used state', {}, { consumed_at: '2020-01-01T00:00:00.000Z' }],
  ])('refuses %s before the code is exchanged', async (_name, args, row) => {
    pendingState(row);
    const before = { ...mocks.rows[0] };
    await expect(
      completeInventorySquareOAuthCallback({ ...callback, ...args })
    ).rejects.toThrow('Square OAuth state is invalid');
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.saveToken).not.toHaveBeenCalled();
    expect(mocks.rows[0]).toEqual(before);
  });

  it('lets only one of two simultaneous callbacks connect', async () => {
    const results = await Promise.allSettled([
      completeInventorySquareOAuthCallback(callback),
      completeInventorySquareOAuthCallback(callback),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(mocks.exchange).toHaveBeenCalledTimes(1);
  });

  it('does not reopen the state when the exchange fails', async () => {
    mocks.exchange.mockRejectedValue(new Error('exchange failed'));
    await expect(
      completeInventorySquareOAuthCallback(callback)
    ).rejects.toThrow('exchange failed');
    await expect(getInventorySquareOAuthWorkspaceId('state')).resolves.toBe(
      null
    );
  });

  it('finds the workspace of a pending state only', async () => {
    await expect(getInventorySquareOAuthWorkspaceId('state')).resolves.toBe(
      'workspace'
    );
    await expect(getInventorySquareOAuthWorkspaceId('unknown')).resolves.toBe(
      null
    );
  });
});
