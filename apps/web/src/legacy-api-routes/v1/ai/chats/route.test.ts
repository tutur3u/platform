import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const USER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';

type Chat = {
  id: string;
  creator_id: string;
  created_at: string;
  is_public: boolean;
};
const mocks = vi.hoisted(() => ({
  chats: [] as Chat[],
  error: null as { message: string } | null,
  read: vi.fn(),
}));

/** Applies what the route asks of the table, as PostgREST does. */
function chatsTable() {
  let rows = [...mocks.chats];
  const query = {
    select: () => query,
    eq: (column: keyof Chat, value: unknown) => {
      rows = rows.filter((row) => row[column] === value);
      return query;
    },
    order: (column: keyof Chat, { ascending }: { ascending: boolean }) => {
      rows.sort((a, b) => String(a[column]).localeCompare(String(b[column])));
      if (!ascending) rows.reverse();
      return query;
    },
    limit: (count: number) => {
      rows = rows.slice(0, count);
      return query;
    },
    // biome-ignore lint/suspicious/noThenProperty: a query is awaited.
    then: (resolve: (result: unknown) => void) => {
      mocks.read();
      resolve({ data: mocks.error ? null : rows, error: mocks.error });
    },
  };
  return query;
}

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => {
      if (table !== 'ai_chats') throw new Error(`Unexpected table: ${table}`);
      return chatsTable();
    },
  }),
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        context: { user: { id: string } }
      ) => Promise<Response>
    ) =>
    (request: NextRequest) =>
      handler(request, { user: { id: USER_ID } }),
}));

const chat = (day: number, creator_id = USER_ID, is_public = false): Chat => ({
  id: `chat-${creator_id === USER_ID ? 'own' : 'other'}-${day}`,
  creator_id,
  created_at: `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`,
  is_public,
});
const read = async (query = '') => {
  const { GET } = await import('./route');
  return GET(
    new Request(`http://localhost/api/v1/ai/chats${query}`) as NextRequest
  );
};
const ids = async (query?: string) =>
  ((await (await read(query)).json()) as Chat[]).map(({ id }) => id);

describe('GET /api/v1/ai/chats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.error = null;
    mocks.chats = [
      chat(1),
      chat(3),
      chat(2),
      chat(9, OTHER_ID),
      chat(8, OTHER_ID, true),
    ];
  });

  it('returns all chats of the caller, newest first, without a limit', async () => {
    expect(await ids()).toEqual(['chat-own-3', 'chat-own-2', 'chat-own-1']);
  });

  it('returns the newest ones with a limit', async () => {
    expect(await ids('?limit=2')).toEqual(['chat-own-3', 'chat-own-2']);
  });

  it.each(['', '?limit=1', '?limit=50'])(
    "never returns another person's chat (%s)",
    async (query) => {
      const found = await ids(query);
      expect(found.length).toBeGreaterThan(0);
      expect(found.join()).not.toContain('other');
    }
  );

  it.each(['', '0', '-1', '51', '999999999999', '1.5', 'all', '5&limit=6'])(
    'answers 400 to limit=%s without reading chats',
    async (limit) => {
      const response = await read(`?limit=${limit}`);
      expect(response.status).toBe(400);
      expect(mocks.read).not.toHaveBeenCalled();
    }
  );

  it('answers 500 without the reason when the read fails', async () => {
    mocks.error = { message: 'secret reason' };
    const response = await read('?limit=5');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret reason');
  });
});
