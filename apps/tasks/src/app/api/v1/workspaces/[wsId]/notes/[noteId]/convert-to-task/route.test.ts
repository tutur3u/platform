import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  sessionClient: null as unknown,
  userId: '00000000-0000-4000-8000-000000000005',
  verifyWorkspaceMembershipType: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  normalizeWorkspaceId: async (id: string) => id,
  verifyWorkspaceMembershipType: mocks.verifyWorkspaceMembershipType,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (
      handler: (
        request: NextRequest,
        auth: unknown,
        params: unknown
      ) => Promise<Response>
    ) =>
    async (
      request: NextRequest,
      { params }: { params: Promise<Record<string, string>> }
    ) =>
      handler(
        request,
        { supabase: mocks.sessionClient, user: { id: mocks.userId } },
        await params
      ),
}));

import { POST } from './route';

const WS = '00000000-0000-4000-8000-000000000001';
const OTHER_WS = '00000000-0000-4000-8000-000000000002';
const NOTE = '00000000-0000-4000-8000-000000000003';
const LIST = '00000000-0000-4000-8000-000000000004';
const SOMEONE_ELSE = '00000000-0000-4000-8000-000000000006';

type Row = Record<string, unknown>;

let boardWsId: string;
let note: Row;
let inserted: Row[];
let archived: Row[];

/** Returns the row only when every filter matches it. */
function reader(row: Row) {
  let matches = true;
  const query = {
    eq: (column: string, value: unknown) => {
      matches &&= row[column] === value;
      return query;
    },
    select: () => query,
    single: async () =>
      matches
        ? { data: row, error: null }
        : { data: null, error: { code: 'PGRST116' } },
  };
  return query;
}

const convert = () =>
  POST(
    new NextRequest('https://tasks.tuturuuu.com/convert', {
      body: JSON.stringify({ listId: LIST }),
      method: 'POST',
    }),
    { params: Promise.resolve({ noteId: NOTE, wsId: WS }) } as never
  );

describe('turning a note into a task', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    boardWsId = WS;
    inserted = [];
    archived = [];
    note = {
      archived: false,
      content: { content: [], type: 'doc' },
      creator_id: mocks.userId,
      id: NOTE,
      title: 'Buy paper',
      ws_id: WS,
    };
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: true });
    mocks.sessionClient = {
      from: (table: string) => {
        if (table === 'task_lists')
          return reader({ board_id: 'board', id: LIST, name: 'To do' });
        if (table !== 'notes') throw new Error(`Unexpected table: ${table}`);
        const update = { eq: () => update, error: null };
        return Object.assign(reader(note), {
          update: (row: Row) => {
            archived.push(row);
            return update;
          },
        });
      },
    };
    mocks.createAdminClient.mockResolvedValue({
      from: (table: string) => {
        if (table === 'workspace_boards')
          return reader({ id: 'board', ws_id: boardWsId });
        if (table !== 'tasks') throw new Error(`Unexpected table: ${table}`);
        return {
          insert: (row: Row) => {
            inserted.push(row);
            return reader({ id: 'task', ...row });
          },
        };
      },
    });
  });

  it('creates the task in the name of the member', async () => {
    const response = await convert();
    expect(response.status).toBe(200);
    expect(inserted).toEqual([
      expect.objectContaining({
        creator_id: mocks.userId,
        list_id: LIST,
        name: 'Buy paper',
      }),
    ]);
    expect(archived).toEqual([{ archived: true }]);
  });

  it('refuses someone from outside', async () => {
    mocks.verifyWorkspaceMembershipType.mockResolvedValue({ ok: false });
    expect((await convert()).status).toBe(403);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each([
    ['of another member', { creator_id: SOMEONE_ELSE }],
    ['of another workspace', { ws_id: OTHER_WS }],
  ])('answers 404 for a note %s', async (_label, change) => {
    note = { ...note, ...change };
    expect((await convert()).status).toBe(404);
    expect(inserted).toEqual([]);
  });

  it('refuses a list of another workspace', async () => {
    boardWsId = OTHER_WS;
    expect((await convert()).status).toBe(400);
    expect(inserted).toEqual([]);
    expect(archived).toEqual([]);
  });
});
