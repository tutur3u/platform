// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readClassDay, withHandIns } from './parent-class-day';
import {
  finishHomeworkFile,
  saveHomework,
  startHomeworkFile,
} from './parent-homework';
import type { Parent } from './parent-responses';

const mocks = vi.hoisted(() => ({
  files: vi.fn(),
  promised: vi.fn(),
  remove: vi.fn(),
  rpc: vi.fn(),
  sign: vi.fn(),
  start: vi.fn(),
}));

/** A table whose calls are recorded and answered by `mocks.files`. */
const table = () => {
  const calls: [string, ...unknown[]][] = [];
  const chain: object = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name === 'then'
          ? // The table itself is awaited before it is asked anything.
            calls.length > 0 &&
            ((done: (value: unknown) => unknown) =>
              Promise.resolve(mocks.files(calls)).then(done))
          : (...args: unknown[]) => {
              calls.push([name, ...args]);
              return chain;
            },
    }
  );
  return chain;
};
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    schema: () => ({ from: table, rpc: mocks.rpc }),
  }),
}));
vi.mock('@/lib/rich-media/files', async (original) => ({
  ...(await original<typeof import('@/lib/rich-media/files')>()),
  deleteMediaFiles: mocks.remove,
  isMediaAsPromised: mocks.promised,
  signMedia: mocks.sign,
  startMediaUpload: mocks.start,
}));

const id = (n: number) =>
  `01000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [item, photo] = [id(1), id(2)];
const parent = { id: id(3), partner: 'easy' } as unknown as Parent;
const params = { childId: id(4), dailyId: id(5), fileId: photo };
const file = {
  id: photo,
  itemId: item,
  kind: 'image',
  path: `.tuturuuu/homework/${photo}.jpg`,
  mime: 'image/jpeg',
  seconds: null,
};
const day = {
  wsId: id(6),
  postId: id(7),
  contactId: id(8),
  content: 'Read',
  formatted_content: null,
  homework_content: [
    { id: item, title: 'Write', description: 'Page 3', max_score: 10 },
  ],
  homework_details_content: {
    note: { text: 'Be neat', content: null },
    items: {},
    hand_in: { [item]: { image: { min: 1, max: 2 } } },
    deadline: '2026-12-28T13:00:00.000Z',
  },
  version: 2,
  draft: { [item]: { files: [photo], text: '' } },
  answers: null,
  submittedAt: null,
  files: [file],
};
const args = {
  p_partner: 'easy',
  p_parent_id: parent.id,
  p_child_id: params.childId,
  p_release_id: params.dailyId,
};
const request = (body?: unknown) =>
  new NextRequest('https://example.test/api', {
    method: 'POST',
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
const answers = day.draft;
const answered = async (pending: Promise<Response>) => {
  const response = await pending;
  return [response.status, await response.json()] as const;
};
let found: unknown;
let results: Record<string, unknown>;

beforeEach(() => {
  found = day;
  results = {
    save_partner_parent_homework: {
      status: 'saved',
      version: 3,
      submittedAt: '2026-12-28T12:00:00Z',
    },
    claim_unused_homework_files: [],
  };
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === 'read_partner_parent_class_day' ? found : results[name],
    error: null,
  }));
  mocks.files.mockReturnValue({ data: null, count: 0, error: null });
  mocks.sign.mockResolvedValue('https://files.example.test/a');
  mocks.start.mockImplementation(async (_ws, _folder, { id: made }) => ({
    id: made,
  }));
  mocks.promised.mockResolvedValue(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('reading a class day', () => {
  it('gives the work and links, never where files are stored', async () => {
    const [status, body] = await answered(
      readClassDay(request(), parent, params)
    );
    expect(status).toBe(200);
    expect(body.day).toEqual({
      id: params.dailyId,
      content: null,
      note: { text: 'Be neat', content: null },
      deadline: '2026-12-28T13:00:00.000Z',
      homework: [
        {
          id: item,
          title: 'Write',
          description: 'Page 3',
          content: null,
          handIn: { image: { min: 1, max: 2 } },
        },
      ],
      media: [],
      version: 2,
      draft: answers,
      answers: null,
      submittedAt: null,
      review: null,
      returnedAt: null,
      files: [
        {
          id: photo,
          itemId: item,
          kind: 'image',
          seconds: null,
          url: 'https://files.example.test/a',
        },
      ],
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      'read_partner_parent_class_day',
      args
    );
  });

  it('says nothing about a day this parent cannot read', async () => {
    found = null;
    for (const handle of [
      readClassDay,
      saveHomework,
      startHomeworkFile,
      finishHomeworkFile,
    ]) {
      expect((await handle(request({}), parent, params)).status).toBe(404);
      expect((await handle(request({}), parent, { childId: 'x' })).status).toBe(
        404
      );
    }
    expect(mocks.sign).not.toHaveBeenCalled();
    expect(mocks.files).not.toHaveBeenCalled();
  });

  it('refuses a file outside the folder of homework', async () => {
    found = { ...day, files: [{ ...file, path: 'private/a.jpg' }] };
    expect((await readClassDay(request(), parent, params)).status).toBe(503);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('marks the listed days to read in full, or leaves them as they are', async () => {
    const more = {
      handIn: true,
      deadline: null,
      submittedAt: null,
    };
    results.read_partner_parent_hand_ins = [{ id: id(5), ...more }];
    const days = [{ id: id(5) }, { id: id(9) }];
    expect(await withHandIns({}, days)).toEqual([
      { id: id(5), more: { ...more, returnedAt: null, redo: false } },
      { id: id(9) },
    ]);
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect(await withHandIns({}, days)).toEqual(days);
  });
});

describe('handing in', () => {
  const save = (change: object = {}) =>
    answered(
      saveHomework(
        request({ version: 2, answers, submit: true, ...change }),
        parent,
        params
      )
    );

  it('saves answers that fit the questions', async () => {
    expect(await save()).toEqual([
      200,
      { version: 3, submittedAt: '2026-12-28T12:00:00Z' },
    ]);
    expect(mocks.rpc).toHaveBeenLastCalledWith('save_partner_parent_homework', {
      ...args,
      p_version: 2,
      p_answers: answers,
      p_submit: true,
    });
  });

  it('refuses incomplete, foreign and outdated work', async () => {
    const refused = async (change: object) => {
      const answer = await save(change);
      expect(mocks.rpc).not.toHaveBeenCalledWith(
        'save_partner_parent_homework',
        expect.anything()
      );
      return answer;
    };
    expect(await refused({ answers: {} })).toEqual([400, { error: 'missing' }]);
    expect(
      await refused({ answers: { [item]: { files: [id(99)], text: '' } } })
    ).toEqual([400, { error: 'invalid' }]);
    expect(
      await refused({ answers: { [id(99)]: { files: [], text: '' } } })
    ).toEqual([409, { error: 'changed' }]);
    expect(await refused({ version: 1 })).toEqual([409, { error: 'changed' }]);
    expect(await refused({ extra: 1 })).toEqual([
      400,
      { error: 'invalid_request' },
    ]);
  });

  it('asks again only for questions that have to be done again', async () => {
    const passed = { passed: true, score: 9, comment: 'Lovely' };
    const other = id(9);
    const open = { [other]: { files: [], text: 'We went' } };
    const details = day.homework_details_content;
    found = {
      ...day,
      homework_content: [
        ...day.homework_content,
        { id: other, title: 'Speak', description: null, max_score: null },
      ],
      homework_details_content: {
        ...details,
        hand_in: { ...details.hand_in, [other]: { text: { required: true } } },
      },
      review: { [item]: passed },
      returnedAt: '2026-12-29T12:00:00Z',
    };
    const [, body] = await answered(readClassDay(request(), parent, params));
    expect(body.day).toMatchObject({
      review: { [item]: passed },
      returnedAt: '2026-12-29T12:00:00Z',
    });
    // The database keeps the answer of a question that passed.
    expect((await save({ answers: open }))[0]).toBe(200);
    expect(await save({ answers: {} })).toEqual([400, { error: 'missing' }]);
    expect(
      await answered(
        startHomeworkFile(
          request({
            itemId: item,
            kind: 'image',
            type: 'image/jpeg',
            size: 1000,
            seconds: null,
          }),
          parent,
          params
        )
      )
    ).toEqual([400, { error: 'file_refused' }]);

    found = { ...day, review: { [item]: { ...passed, passed: false } } };
    expect(await save({ answers: {} })).toEqual([400, { error: 'missing' }]);
  });

  it('reports a change that came in between', async () => {
    results.save_partner_parent_homework = { status: 'changed' };
    expect(await save()).toEqual([409, { error: 'changed' }]);
    results.save_partner_parent_homework = { status: 'missing' };
    expect((await save())[0]).toBe(404);
  });
});

describe('uploading', () => {
  const start = (change: object = {}) =>
    answered(
      startHomeworkFile(
        request({
          itemId: item,
          kind: 'image',
          type: 'image/jpeg',
          size: 1000,
          seconds: null,
          ...change,
        }),
        parent,
        params
      )
    );

  it('starts an upload only for what the question takes', async () => {
    const [status] = await start();
    expect(status).toBe(201);
    expect(mocks.start).toHaveBeenCalledWith(day.wsId, '.tuturuuu/homework', {
      id: expect.any(String),
      size: 1000,
      type: 'image/jpeg',
    });
    mocks.start.mockClear();
    expect(await start({ type: 'image/gif' })).toEqual([
      400,
      { error: 'file_refused' },
    ]);
    expect((await start({ itemId: id(99) }))[0]).toBe(400);
    expect((await start({ size: 11 * 1024 * 1024 }))[0]).toBe(400);
    mocks.files.mockReturnValue({ count: 120, error: null });
    expect(await start()).toEqual([429, { error: 'file_limit' }]);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  const finish = () => answered(finishHomeworkFile(request(), parent, params));
  const row = {
    id: photo,
    ws_id: day.wsId,
    path: file.path,
    mime: file.mime,
    size_bytes: 1000,
    ready_at: null,
  };

  it('accepts a file that is what the phone said', async () => {
    mocks.files.mockImplementation((calls: [string][]) => ({
      data: calls.some(([name]) => name === 'update') ? [{ id: photo }] : row,
      error: null,
    }));
    expect(await finish()).toEqual([
      200,
      { id: photo, url: 'https://files.example.test/a' },
    ]);
    const [calls] = mocks.files.mock.calls[0] ?? [];
    expect(calls).toContainEqual(['eq', 'contact_id', day.contactId]);
    expect(calls).toContainEqual(['eq', 'post_id', day.postId]);
  });

  it('deletes a file that is something else', async () => {
    mocks.files.mockReturnValue({ data: row, error: null });
    mocks.promised.mockResolvedValue(false);
    mocks.remove.mockResolvedValue([photo]);
    expect(await finish()).toEqual([400, { error: 'file_refused' }]);
    expect(mocks.remove).toHaveBeenCalledWith(day.wsId, [
      expect.objectContaining({ path: file.path }),
    ]);
  });
});
