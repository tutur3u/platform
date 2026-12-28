vi.mock('@/lib/marking-ready', () => ({ markingReady: async () => true }));
import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const id = (n: number) =>
  `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const POST = id(1);
const COURSE = id(2);
const ITEM = id(3);
const AN = id(4);
const BINH = id(5);
const OUTSIDER = id(6);

const state = vi.hoisted(() => ({
  conflict: false,
  can: true,
  deleted: [] as string[],
  emailed: [] as string[],
  /** Items that are only ticked, besides the marked one. */
  items: [] as string[],
  members: [] as string[],
  saved: [] as Record<string, unknown>[],
  written: [] as Record<string, unknown>[],
}));

/** The few query calls the route makes, over the rows in `state`. */
function table(name: string) {
  let wanted: string[] = [];
  let mode: 'delete' | 'read' = 'read';
  const rows = () => {
    if (name === 'user_group_posts') {
      return [
        {
          homework_content: [
            { description: null, id: ITEM, max_score: 10, title: 'Essay' },
            ...state.items.map((id) => ({
              description: null,
              id,
              max_score: null,
              title: 'Read',
            })),
          ],
          id: POST,
        },
      ];
    }
    if (name === 'workspace_user_groups_users') {
      return state.members
        .filter((user_id) => wanted.includes(user_id))
        .map((user_id) => ({ user_id }));
    }
    if (name !== 'user_group_post_checks') return [];
    const found = state.saved.filter((row) =>
      wanted.includes(String(row.user_id))
    );
    if (mode === 'read') return found;
    const gone = found.filter(
      (row) => !state.emailed.includes(String(row.user_id))
    );
    state.deleted.push(...gone.map((row) => String(row.user_id)));
    return gone;
  };
  const query: Record<string, unknown> = {
    delete: () => {
      mode = 'delete';
      return query;
    },
    in: (column: string, values: string[]) => {
      if (column === 'user_id') wanted = values;
      return query;
    },
    insert: async () => ({ error: null }),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    single: async () => ({ data: rows()[0], error: null }),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null }).then(resolve),
    upsert: async (values: Record<string, unknown>[]) => {
      state.written.push(...values);
      return { error: null };
    },
  };
  for (const call of ['eq', 'is', 'returns', 'select', 'update']) {
    query[call] = () => query;
  }
  return query;
}

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest) =>
      handler(
        request,
        { user: { id: id(9) } },
        { courseId: COURSE, postId: POST, wsId: 'center' }
      ),
}));
vi.mock('@tuturuuu/education-core/teach/api', () => ({
  requireTeachWorkspaceAccess: async () => {
    const db = {
      from: table,
      rpc: async (
        name: string,
        args: {
          p_post_id: string;
          p_can_approve: boolean;
          p_changes: {
            version: string | null;
            user_id: string;
            expected: unknown;
            blank: boolean;
            patch: Record<string, unknown>;
          }[];
        }
      ) => {
        expect(name).toBe('save_teach_results');
        expect(args.p_can_approve).toBe(state.can);
        if (
          state.conflict ||
          args.p_changes.some(
            (change) =>
              change.version !==
              (state.saved.find((row) => row.user_id === change.user_id)
                ?.mark_version ?? null)
          )
        )
          return { error: { code: 'PT409' } };
        for (const change of args.p_changes) {
          expect(change.expected).toEqual(
            state.saved.find((row) => row.user_id === change.user_id) ?? null
          );
          if (change.blank && !state.emailed.includes(change.user_id)) {
            if (change.expected) state.deleted.push(change.user_id);
          } else {
            state.written.push({ ...change.patch, post_id: args.p_post_id });
          }
        }
        return { error: null };
      },
    };
    return {
      can: (permission: string) => permission !== 'approve_posts' || state.can,
      normalizedWsId: id(8),
      sbAdmin: { ...db, schema: () => db },
      userId: id(9),
    };
  },
  validateTeachCourse: async () => ({ id: COURSE }),
}));

const result = (
  user_id: string,
  score: number | null,
  notes: string | null = null
) => ({
  homework_results: { [ITEM]: { completed: score !== null, score } },
  is_completed: false,
  notes,
  user_id,
});
async function save(...results: object[]) {
  const { PUT } = await import('./route');
  const response = await PUT(
    new NextRequest('http://localhost/results', {
      body: JSON.stringify(results.map((row) => ({ version: null, ...row }))),
      method: 'PUT',
    })
  );
  return response.status;
}

beforeEach(() => {
  Object.assign(state, {
    conflict: false,
    can: true,
    deleted: [],
    emailed: [],
    items: [],
    members: [AN, BINH],
    saved: [],
    written: [],
  });
});

it('saves a mark as homework done, waiting for approval', async () => {
  expect(await save(result(AN, 8, ' Good. '))).toBe(200);
  expect(state.written).toEqual([
    {
      homework_results: { [ITEM]: { completed: true, score: 8 } },
      is_completed: true,
      notes: 'Good.',
      post_id: POST,
      user_id: AN,
    },
  ]);
});

it('reports conflicts without retrying stale edits or deletions', async () => {
  state.conflict = true;
  state.saved = [result(AN, 7)];
  expect(await save(result(AN, null))).toBe(409);
  expect(state.written).toEqual([]);
  expect(state.deleted).toEqual([]);
});

it('refuses a stale browser edit even when the server has already read the newer comment', async () => {
  state.saved = [{ ...result(AN, 7, 'New comment'), mark_version: id(77) }];
  expect(await save({ user_id: AN, notes: null, version: id(76) })).toBe(409);
  expect(state.deleted).toEqual([]);
  expect(state.written).toEqual([]);
});

it('refuses a mark above the maximum before it removes anything', async () => {
  state.saved = [result(BINH, 5)];
  expect(await save(result(AN, 11), result(BINH, null))).toBe(400);
  expect(state.deleted).toEqual([]);
  expect(state.written).toEqual([]);
});

it('refuses someone who is not in the class', async () => {
  expect(await save(result(OUTSIDER, 8))).toBe(400);
  expect(state.written).toEqual([]);
});

it('removes a cleared result, but keeps one that was emailed', async () => {
  // A saved mark counts as homework done.
  const done = { is_completed: true };
  state.saved = [
    { ...result(AN, 5), ...done },
    { ...result(BINH, 5), ...done },
  ];
  state.emailed = [BINH];
  const { homework_results } = result(AN, null);
  expect(
    await save(
      { homework_results, user_id: AN },
      { homework_results, user_id: BINH }
    )
  ).toBe(200);
  expect(state.deleted).toEqual([AN]);
  expect(state.written).toMatchObject([{ is_completed: false, user_id: BINH }]);
});

it('does not save a result for a student who has none', async () => {
  expect(await save(result(AN, null))).toBe(200);
  expect(state.written).toEqual([]);
});

it('keeps what was saved since the page loaded', async () => {
  state.saved = [result(AN, 5, 'a'.repeat(600)), result(BINH, 6)];
  const { homework_results } = result(AN, 8);
  expect(
    await save(
      { homework_results, user_id: AN },
      { notes: 'Good.', user_id: BINH }
    )
  ).toBe(200);
  expect(state.deleted).toEqual([]);
  const [mark, feedback] = state.written;
  expect(mark).toMatchObject({ is_completed: true, user_id: AN });
  expect(mark).not.toHaveProperty('notes');
  expect(feedback).toMatchObject({ notes: 'Good.', user_id: BINH });
  expect(feedback).not.toHaveProperty('homework_results');
});

it('keeps a tick the student set in Learn', async () => {
  state.saved = [
    { homework_results: {}, is_completed: true, notes: 'Old', user_id: AN },
  ];
  expect(await save({ notes: null, user_id: AN })).toBe(200);
  expect(state.deleted).toEqual([]);
  expect(state.written).toMatchObject([{ is_completed: true, notes: null }]);
});

it('keeps the marks of the other homework items', async () => {
  const other = id(7);
  const done = { completed: true, score: null };
  state.items = [other];
  state.saved = [
    {
      homework_results: { [other]: done },
      is_completed: false,
      notes: null,
      user_id: AN,
    },
  ];
  const { homework_results } = result(AN, 8);
  expect(await save({ homework_results, user_id: AN })).toBe(200);
  expect(state.written).toMatchObject([
    {
      homework_results: {
        [ITEM]: { completed: true, score: 8 },
        [other]: done,
      },
      is_completed: true,
    },
  ]);
});
