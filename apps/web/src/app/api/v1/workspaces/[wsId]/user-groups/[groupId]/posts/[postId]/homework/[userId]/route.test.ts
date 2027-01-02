// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const mocks = vi.hoisted(() => ({
  options: [] as unknown[],
  flag: true,
  permissions: [] as string[],
  exists: vi.fn(),
  rpc: vi.fn(),
  rows: {} as Record<string, unknown>,
  filters: [] as unknown[][],
  sign: vi.fn(),
}));
vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: async () => undefined,
}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handle: (...args: unknown[]) => Promise<Response>,
    options: unknown
  ) => {
    mocks.options.push(options);
    return (request: NextRequest, params: unknown) =>
      handle(request, { user: { id: 'staff' } }, params);
  },
}));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return mocks.flag;
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () => ({
    wsId: 'workspace',
    containsPermission: (name: string) => mocks.permissions.includes(name),
  }),
}));
vi.mock('@tuturuuu/users-core/lib/user-groups/route-helpers', () => ({
  hasUserGroupPostInWorkspace: mocks.exists,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({
      rpc: mocks.rpc,
      from: (table: string) => {
        const result = { data: mocks.rows[table] ?? null, error: null };
        const chain: object = new Proxy(
          {},
          {
            get: (_, name: string) =>
              name === 'then'
                ? (done: (value: unknown) => unknown) =>
                    Promise.resolve(result).then(done)
                : (...args: unknown[]) => {
                    mocks.filters.push([table, name, ...args]);
                    return chain;
                  },
          }
        );
        return chain;
      },
    }),
  }),
}));
vi.mock('@/lib/rich-media/files', () => ({ signMedia: mocks.sign }));

const id = (n: number) =>
  `01000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [item, photo, old] = [id(1), id(2), id(3)];
const params = { wsId: 'ws', groupId: id(4), postId: id(5), userId: id(6) };
const first = '2026-12-28T12:00:00+00:00';
const back = '2026-12-29T12:00:00+00:00';
const again = '2026-12-30T12:00:00+00:00';
const review = { [item]: { passed: false, score: 4, comment: 'Again' } };
const work = (files: string[]) => ({ [item]: { files, text: '' } });
const file = (fileId: string) => ({
  id: fileId,
  kind: 'image',
  path: `.tuturuuu/homework/${fileId}.jpg`,
  mime: 'image/jpeg',
  seconds: null,
});

type Handler = (request: NextRequest, params: unknown) => Promise<Response>;
const call = async (handler: unknown, body?: unknown, named = params) => {
  const response = await (handler as Handler)(
    new NextRequest('https://example.test/api', {
      method: body === undefined ? 'GET' : 'POST',
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    named
  );
  return [response.status, await response.json()] as const;
};

beforeEach(() => {
  mocks.flag = true;
  mocks.permissions = ['view_user_groups_posts', 'update_user_groups_posts'];
  mocks.filters = [];
  mocks.exists.mockReset().mockResolvedValue(true);
  mocks.rpc.mockReset().mockResolvedValue({
    data: { status: 'returned', returnedAt: back, told: 1 },
    error: null,
  });
  mocks.sign
    .mockReset()
    .mockImplementation(async (_ws, path) => `https://files.test/${path}`);
  mocks.rows = {
    homework_submissions: {
      id: id(7),
      answers_content: work([photo]),
      submitted_at: again,
      returned_at: back,
    },
    homework_returns: [
      {
        answers_content: work([old]),
        submitted_at: first,
        review_content: review,
        returned_at: back,
      },
    ],
    homework_submission_files: [file(photo), file(old), file(id(8))],
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('handed in homework for staff', () => {
  it('admits Contacts sessions, never ones from the command line', () => {
    expect(mocks.options).toEqual([
      { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } },
      { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } },
    ]);
  });

  it('gives every attempt, newest first, with links only to its files', async () => {
    const [status, body] = await call(GET);
    expect(status).toBe(200);
    expect(
      body.attempts.map(
        (attempt: {
          submittedAt: string;
          returnedAt: string | null;
          review: unknown;
          answers: Record<string, { files: { id: string }[] }>;
        }) => [
          attempt.submittedAt,
          attempt.returnedAt,
          attempt.review,
          attempt.answers[item]?.files.map((entry) => entry.id),
        ]
      )
    ).toEqual([
      [again, null, null, [photo]],
      [first, back, review, [old]],
    ]);
    expect(JSON.stringify(body)).not.toContain('"path"');
    expect(mocks.sign).toHaveBeenCalledTimes(2);
    expect(mocks.filters).toContainEqual([
      'homework_submissions',
      'eq',
      'ws_id',
      'workspace',
    ]);
  });

  it('shows returned work once, and survives a file it cannot reach', async () => {
    mocks.rows.homework_submissions = {
      ...(mocks.rows.homework_submissions as object),
      submitted_at: first,
    };
    mocks.sign.mockRejectedValue(new Error('gone'));
    const [status, body] = await call(GET);
    expect(status).toBe(200);
    expect(body.attempts).toHaveLength(1);
    expect(body.attempts[0].answers[item].files[0].url).toBeNull();
  });

  it('returns marks for the work that was read', async () => {
    expect(await call(POST, { submittedAt: again, review })).toEqual([
      200,
      { returnedAt: back, told: 1 },
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith('return_homework', {
      p_ws_id: 'workspace',
      p_post_id: params.postId,
      p_contact_id: params.userId,
      p_actor: 'staff',
      p_submitted_at: again,
      p_review: review,
    });
  });

  it('refuses staff without the permission', async () => {
    mocks.permissions = ['view_user_groups_posts'];
    expect((await call(POST, { submittedAt: again, review }))[0]).toBe(403);
    expect((await call(GET))[0]).toBe(200);
    mocks.permissions = [];
    expect((await call(GET))[0]).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('finds nothing in another class, for odd names or while it is off', async () => {
    expect((await call(GET, undefined, { ...params, userId: 'x' }))[0]).toBe(
      404
    );
    mocks.exists.mockResolvedValue(false);
    for (const [handler, body] of [
      [GET, undefined],
      [POST, { submittedAt: again, review }],
    ] as const) {
      expect((await call(handler, body))[0]).toBe(404);
    }
    mocks.exists.mockResolvedValue(true);
    mocks.flag = false;
    expect((await call(GET))[0]).toBe(404);
    mocks.flag = true;
    mocks.rows.homework_submissions = null;
    expect((await call(GET))[0]).toBe(404);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('refuses marks that do not fit, and reports changed work', async () => {
    const give = async (body: unknown = { submittedAt: again, review }) =>
      (await call(POST, body))[0];
    expect(await give({ submittedAt: again })).toBe(400);
    expect(await give({ submittedAt: 'today', review })).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '22023' } });
    expect(await give()).toBe(400);
    mocks.rpc.mockResolvedValue({ data: { status: 'changed' }, error: null });
    expect(await give()).toBe(409);
    mocks.rpc.mockResolvedValue({ data: { status: 'missing' }, error: null });
    expect(await give()).toBe(404);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '57014' } });
    expect(await give()).toBe(503);
  });
});
