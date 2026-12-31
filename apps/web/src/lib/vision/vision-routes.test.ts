import {
  badBoards,
  badPhotos,
  goodBoards,
  goodPhotos,
  samplePhoto,
} from '@tuturuuu/vision-core/samples';
import { photoId } from '@tuturuuu/vision-core/photo';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as ERASE } from '@/app/api/v1/workspaces/[wsId]/vision/boards/[boardId]/erase/route';
import { POST as RESTORE } from '@/app/api/v1/workspaces/[wsId]/vision/boards/[boardId]/restore/route';
import {
  GET as READ,
  PUT,
} from '@/app/api/v1/workspaces/[wsId]/vision/boards/[boardId]/route';
import { POST as TRASH } from '@/app/api/v1/workspaces/[wsId]/vision/boards/[boardId]/trash/route';
import { GET as LIST } from '@/app/api/v1/workspaces/[wsId]/vision/boards/route';
import {
  GET as READ_PHOTO,
  PUT as PUT_PHOTO,
} from '@/app/api/v1/workspaces/[wsId]/vision/photos/[photoId]/route';
import { GET as ROOM } from '@/app/api/v1/workspaces/[wsId]/vision/room/route';

const WS = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const BOARD = '33333333-3333-4333-8333-333333333333';
const AT = `https://tuturuuu.com/api/v1/workspaces/${WS}/vision`;
const COOKIE = { cookie: 'sb-made-up-auth-token=x' };

type Answer = { data?: unknown; error?: { code: string } | null };
const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  account: {} as Record<string, unknown>,
  claims: {} as Record<string, unknown>,
  options: [] as Record<string, unknown>[],
  limits: [] as string[],
  over: '' as string,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  answers: {} as Record<string, unknown>,
  files: new Map<string, Uint8Array>(),
  upload: 'ok' as 'ok' | 'fails' | 'throws' | 'half',
  provider: 'supabase' as 'supabase' | 'r2' | 'broken',
  asked: [] as string[],
  on: true,
  switches: [] as unknown[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (
      request: Request,
      auth: object,
      params: unknown
    ) => Promise<Response>,
    options: Record<string, unknown>
  ) => {
    mocks.options.push(options);
    return async (request: Request, context: { params: Promise<unknown> }) =>
      mocks.user
        ? handler(
            request,
            {
              user: mocks.user,
              supabase: {
                auth: {
                  getUser: async () => ({
                    data: { user: { ...mocks.user, ...mocks.account } },
                    error: null,
                  }),
                  getClaims: async () => ({
                    data: { claims: { sub: mocks.user?.id, ...mocks.claims } },
                    error: null,
                  }),
                },
              },
            },
            await context.params
          )
        : NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  },
}));
vi.mock('@/lib/feature-flags/server', () => ({
  isFeatureEnabled: async (key: string, context: { request?: Request }) => {
    mocks.switches.push([key, context.request instanceof Request]);
    return mocks.on;
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: async (key: string) => {
    mocks.limits.push(key);
    const reset = Math.floor(Date.now() / 1000) + 20;
    return { allowed: !mocks.over || !key.includes(mocks.over), reset };
  },
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  extractIPFromHeaders: () => '192.0.2.1',
}));
vi.mock('@tuturuuu/supabase/next/server', () => {
  // No approval of a phone for this session.
  const none = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'maybeSingle'
          ? async () => ({ data: null, error: null })
          : () => none,
    }
  ) as object;
  return {
    getBearerAccessToken: (request: Request) =>
      request.headers.get('authorization')?.replace('Bearer ', ''),
    createAdminClient: async () => ({
      from: () => none,
      schema: (schema: string) => ({
        rpc: async (name: string, args: Record<string, unknown>) => {
          if (schema !== 'private') throw new Error('another schema');
          mocks.calls.push({ name, args });
          const answer = mocks.answers[name];
          const { data = null, error = null } = (
            typeof answer === 'function' ? answer(args) : (answer ?? {})
          ) as Answer;
          return { data, error };
        },
      }),
      storage: {
        from: (bucket: string) => ({
          upload: async (key: string, bytes: Uint8Array) => {
            if (mocks.upload === 'throws') throw new Error('broken off');
            if (mocks.upload === 'fails') return { error: { code: 'x' } };
            const kept = mocks.upload === 'half' ? bytes.slice(0, -1) : bytes;
            mocks.files.set(`${bucket}/${key}`, kept.slice());
            return { error: null };
          },
          download: async (key: string) => {
            const bytes = mocks.files.get(`${bucket}/${key}`);
            return bytes
              ? { data: new Blob([bytes.slice()]), error: null }
              : { data: null, error: { code: 'x' } };
          },
        }),
      },
    }),
  };
});
vi.mock('@tuturuuu/storage-core/workspace-storage-provider-config', () => ({
  resolveWorkspaceStorageConfig: async (wsId: string) => {
    mocks.asked.push(wsId);
    if (mocks.provider === 'broken') throw new Error('no answer');
    return { provider: mocks.provider };
  },
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  getWorkspaceStorageOverviewForProvider: async () => ({ totalSize: 777 }),
}));

const ok = (more: object = {}) => ({ data: { status: 'ok', ...more } });
const inside = { wsId: WS, boardId: BOARD };
const boardBody = (more: object = {}) =>
  JSON.stringify({
    title: 'Năm mới 🎉🎉🎉',
    content: goodBoards[1]?.text,
    created_at: '2026-12-30T08:00:00.000Z',
    changed_at: '2026-12-30T09:00:00.000Z',
    ...more,
  });
const request = (method: string, path: string, init: RequestInit = {}) =>
  new NextRequest(`${AT}${path}`, {
    method,
    ...init,
    headers: {
      ...COOKIE,
      'sec-fetch-site': 'same-origin',
      ...(init.headers as Record<string, string>),
    },
  } as ConstructorParameters<typeof NextRequest>[1]);
const put = (body: BodyInit, headers: Record<string, string> = {}) =>
  PUT(request('PUT', `/boards/${BOARD}`, { body, headers }), {
    params: Promise.resolve(inside),
  });
const putPhoto = (
  bytes: Uint8Array,
  id = photoId(bytes),
  headers: Record<string, string> = {}
) =>
  PUT_PHOTO(
    request('PUT', `/photos/${id}`, {
      body: bytes.slice(),
      headers: { 'content-type': 'image/webp', ...headers },
    }),
    { params: Promise.resolve({ wsId: WS, photoId: id }) }
  );
const step = (
  route: typeof TRASH,
  body: BodyInit = JSON.stringify({ revision: 3 })
) =>
  route(request('POST', `/boards/${BOARD}/step`, { body }), {
    params: Promise.resolve(inside),
  });
const list = (query = '') =>
  LIST(request('GET', `/boards${query}`), {
    params: Promise.resolve({ wsId: WS }),
  });
const room = () =>
  ROOM(request('GET', '/room'), { params: Promise.resolve({ wsId: WS }) });
const names = () => mocks.calls.map(({ name }) => name);
const said = async (response: Response) => [
  response.status,
  ((await response.json()) as { error?: string }).error,
];

beforeEach(() => {
  Object.assign(mocks, {
    user: { id: PERSON },
    account: {},
    claims: {},
    limits: [],
    over: '',
    calls: [],
    answers: {
      vision_put_board: ok({ board: { id: BOARD, revision: 1 } }),
      vision_list_boards: ok({ boards: [] }),
      vision_read_board: ok({ board: { id: BOARD } }),
      vision_step: ok({ revision: 4 }),
      vision_room: ok({ free_bytes: 5 }),
      vision_reserve_photo: { data: { status: 'waiting' } },
      vision_finish_photo: (args: { p_is_there: boolean }) => ({
        data: args.p_is_there ? 'stored' : 'lost',
      }),
    },
    files: new Map(),
    upload: 'ok',
    provider: 'supabase',
    asked: [],
    on: true,
    switches: [],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

/** One request to each route, all of them good ones. */
const all = (): Promise<Response>[] => [
  list(),
  room(),
  READ(request('GET', `/boards/${BOARD}`), { params: Promise.resolve(inside) }),
  put(boardBody()),
  step(TRASH),
  step(RESTORE),
  step(ERASE),
  putPhoto(samplePhoto()),
  READ_PHOTO(request('GET', `/photos/${BOARD}`), {
    params: Promise.resolve({ wsId: WS, photoId: BOARD }),
  }),
];

describe('who may use the boards', () => {
  it('takes no session of another app and no assistant', async () => {
    expect(mocks.options).toHaveLength(9);
    for (const options of mocks.options)
      expect(Object.keys(options).sort()).toEqual([
        'maxPayloadSize',
        'rateLimit',
      ]);
    for (const route of [list, room]) {
      mocks.user = null;
      expect((await route()).status).toBe(401);
    }
    mocks.user = { id: PERSON };
    const headers = { authorization: 'Bearer ttr_app_made_up', cookie: '' };
    expect(await said(await put(boardBody(), headers))).toEqual([
      401,
      'unauthorized',
    ]);
    expect(mocks.calls).toEqual([]);
  });

  it('does nothing while the switch is off', async () => {
    mocks.on = false;
    for (const response of await Promise.all(all()))
      expect(await said(response)).toEqual([503, 'not_ready']);
    expect(mocks.switches).toEqual(Array(9).fill(['VISION_BOARDS_SYNC', true]));
    expect(mocks.calls).toEqual([]);
    expect(mocks.asked).toEqual([]);
    expect(mocks.files.size).toBe(0);
  });

  it('refuses a session that lacks the second step, everywhere', async () => {
    mocks.account = {
      factors: [{ id: 'f', factor_type: 'totp', status: 'verified' }],
    };
    mocks.claims = { aal: 'aal1', session_id: 'made-up' };
    for (const response of await Promise.all(all()))
      expect(await said(response)).toEqual([403, 'second_step_required']);
    expect(mocks.calls).toEqual([]);
    expect(mocks.files.size).toBe(0);

    mocks.claims = { aal: 'aal2', session_id: 'made-up' };
    expect((await list()).status).toBe(200);
  });

  it.each([
    { 'sec-fetch-site': 'cross-site', origin: 'https://example.com' },
    { 'sec-fetch-site': 'same-site', origin: 'https://other.tuturuuu.com' },
    {
      'sec-fetch-site': 'cross-site',
      origin: 'https://example.com',
      authorization: 'Bearer anything',
    },
  ])('refuses a change from another website: %j', async (headers) => {
    expect(await said(await put(boardBody(), headers))).toEqual([
      403,
      'cross_site',
    ]);
    expect(mocks.calls).toEqual([]);
  });

  it('takes a change of the app, which sends no cookie and no origin', async () => {
    const response = await PUT(
      new NextRequest(`/boards/`, {
        method: 'PUT',
        body: boardBody(),
        headers: { authorization: 'Bearer made-up' },
      }),
      { params: Promise.resolve(inside) }
    );
    expect(response.status).toBe(200);
  });

  it('answers the same for a board of somebody else and for none', async () => {
    for (const name of Object.keys(mocks.answers))
      mocks.answers[name] = { data: { status: 'not_found' } };
    mocks.answers.vision_read_photo = { data: { status: 'not_found' } };
    for (const response of await Promise.all(all())) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({
        error: 'not_found',
        code: 'not_found',
      });
    }
    // Nothing about the storage of that workspace was looked up.
    expect(mocks.asked).toEqual([]);
    expect(mocks.files.size).toBe(0);
  });

  it('takes the person from the session, and workspaces only by ID', async () => {
    await put(boardBody());
    expect(mocks.calls[0]?.args).toMatchObject({
      p_ws_id: WS,
      p_actor: PERSON,
    });
    const params = Promise.resolve({ wsId: 'personal' });
    const response = await LIST(request('GET', '/boards'), { params });
    expect(response.status).toBe(404);
  });

  it('counts its requests apart from all others', async () => {
    await list();
    expect(mocks.limits).toEqual([
      'vision:read:ip:192.0.2.1',
      `vision:read:user:${PERSON}`,
    ]);
    for (const over of ['ip:', 'user:']) {
      mocks.over = over;
      const response = await room();
      expect(response.status).toBe(429);
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    }
  });
});

describe('boards', () => {
  it('keeps the exact text and reads the photos from it itself', async () => {
    const board = goodBoards[1];
    const response = await put(boardBody());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.calls).toHaveLength(1);
    expect(mocks.calls[0]?.args).toMatchObject({
      p_id: BOARD,
      p_title: 'Năm mới 🎉🎉🎉',
      p_content: board?.text,
      p_format: 1,
      p_photos: board?.photos,
      p_revision: null,
    });
    // A list from the app doesn't count. It isn't even read.
    expect((await put(boardBody({ photos: [] }))).status).toBe(400);
  });

  it.each(goodBoards)('takes $name', async ({ text }) => {
    expect((await put(boardBody({ content: text }))).status).toBe(200);
  });

  it.each(badBoards)('refuses one with $name', async ({ text, why }) => {
    const expected = { newer: 400, broken: 400, 'too-large': 413 }[why];
    const response = await put(boardBody({ content: text }));
    expect(response.status).toBe(expected);
    expect(mocks.calls).toEqual([]);
  });

  it('refuses a text that would not come back the same', async () => {
    const text = goodBoards[1]?.text ?? '';
    for (const content of [
      ` ${text}`,
      text.replace('"name":""', '"name":"My habit"'),
    ])
      expect((await put(boardBody({ content }))).status).toBe(400);
    for (const more of [
      { title: 'a\u0000b' },
      { title: 'x'.repeat(121) },
      { created_at: 'yesterday' },
      { revision: 0 },
      { revision: 1.5 },
    ])
      expect((await put(boardBody(more))).status).toBe(400);
    expect((await put('{')).status).toBe(400);
    expect(mocks.calls).toEqual([]);
  });

  it('stops reading when too much comes, without being told a size', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 100_000;
        controller.enqueue(new Uint8Array(100_000).fill(32));
      },
    });
    const response = await PUT(
      request('PUT', `/boards/${BOARD}`, {
        body: endless,
        duplex: 'half',
      } as RequestInit),
      { params: Promise.resolve(inside) }
    );
    expect(await said(response)).toEqual([413, 'too_large']);
    expect(sent).toBeLessThan(4_000_000);
    expect(mocks.calls).toEqual([]);
  });

  it.each([
    ['different', 409],
    ['newer', 409],
    ['in_trash', 409],
    ['erased', 410],
    ['photos_missing', 422],
    ['full', 409],
  ])('passes on %s as %i', async (status, number) => {
    mocks.answers.vision_put_board = {
      data: { status, revision: 4, photos: [BOARD], secret: 'x' },
    };
    const response = await put(boardBody({ revision: 3 }));
    expect(response.status).toBe(number);
    expect(await response.json()).toEqual({
      error: status,
      code: status,
      revision: 4,
      photos: [BOARD],
    });
  });

  it('says that it is not ready while the tables are missing', async () => {
    mocks.answers.vision_list_boards = { error: { code: 'PGRST202' } };
    expect(await said(await list())).toEqual([503, 'not_ready']);
  });

  it('never writes down what the database said', async () => {
    mocks.answers.vision_put_board = {
      error: { code: '23514', message: 'My secret board' },
    };
    expect(await said(await put(boardBody()))).toEqual([503, 'try_again']);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain('23514');
    expect(logged).not.toContain('secret');
  });

  it('needs a revision for each step', async () => {
    for (const [route, name] of [
      [TRASH, 'trash'],
      [RESTORE, 'restore'],
      [ERASE, 'erase'],
    ] as const) {
      mocks.calls = [];
      expect(await (await step(route)).json()).toEqual({ revision: 4 });
      expect(mocks.calls[0]?.args).toMatchObject({
        p_step: name,
        p_revision: 3,
      });
      expect((await step(route, '{}')).status).toBe(400);
      expect(mocks.calls).toHaveLength(1);
    }
  });

  it('lists 50 at a time', async () => {
    const boards = Array.from({ length: 50 }, () => ({ id: BOARD }));
    mocks.answers.vision_list_boards = ok({ boards });
    expect(await (await list()).json()).toMatchObject({ next: BOARD });
    await list(`?after=${BOARD}`);
    expect(mocks.calls[1]?.args.p_after).toBe(BOARD);
    expect((await list('?after=x')).status).toBe(400);
  });
});

describe('photos', () => {
  it.each(goodPhotos)('keeps one $name and gives it back', async (sample) => {
    const bytes = new Uint8Array(sample.bytes);
    const id = photoId(bytes);
    expect((await putPhoto(bytes)).status).toBe(200);
    expect(names()).toEqual([
      'vision_room',
      'vision_reserve_photo',
      'vision_finish_photo',
    ]);
    const { args } = mocks.calls[1] ?? { args: {} };
    const key = String(args.p_object_key);
    expect(key).toMatch(
      new RegExp(`^${WS}/\\.tuturuuu/vision/${id}-[0-9a-f]{32}\\.webp$`)
    );
    expect(args).toMatchObject({ p_size: bytes.length, p_elsewhere: null });

    mocks.answers.vision_read_photo = ok({
      object_key: key,
      sha256: args.p_sha256,
      size: bytes.length,
    });
    const back = await READ_PHOTO(request('GET', `/photos/${id}`), {
      params: Promise.resolve({ wsId: WS, photoId: id }),
    });
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);
    expect(back.headers.get('content-type')).toBe('image/webp');
    expect(back.headers.get('cache-control')).toBe('private, no-store');
    expect(back.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it.each(badPhotos)('refuses one $name', async ({ bytes }) => {
    const { status } = await putPhoto(new Uint8Array(bytes), BOARD);
    expect([400, 413, 415]).toContain(status);
    expect(mocks.calls).toEqual([]);
    expect(mocks.files.size).toBe(0);
  });

  it('refuses another ID and another type', async () => {
    expect(await said(await putPhoto(samplePhoto(), BOARD))).toEqual([
      422,
      'wrong_photo',
    ]);
    const type = { 'content-type': 'image/png' };
    const other = await putPhoto(samplePhoto(), undefined, type);
    expect(other.status).toBe(415);
    expect(mocks.calls).toEqual([]);
  });

  it.each(['fails', 'throws', 'half'] as const)(
    'counts no photo when its upload %s',
    async (upload) => {
      mocks.upload = upload;
      expect(await said(await putPhoto(samplePhoto()))).toEqual([
        503,
        'try_again',
      ]);
      const [, reserved, finished] = mocks.calls;
      expect(finished?.args).toEqual({
        p_object_key: reserved?.args.p_object_key,
        p_is_there: false,
      });
    }
  );

  it('does not count when another attempt has taken over', async () => {
    mocks.answers.vision_finish_photo = { data: 'lost' };
    expect(await said(await putPhoto(samplePhoto()))).toEqual([
      503,
      'try_again',
    ]);
  });

  it('writes no file for a photo that is there, or has no room', async () => {
    mocks.answers.vision_reserve_photo = { data: { status: 'stored' } };
    expect((await putPhoto(samplePhoto())).status).toBe(200);
    mocks.answers.vision_reserve_photo = { data: { status: 'full' } };
    expect(await said(await putPhoto(samplePhoto()))).toEqual([409, 'full']);
    expect(mocks.files.size).toBe(0);
    expect(names()).not.toContain('vision_finish_photo');
  });

  it('gives a new name to each attempt', async () => {
    await putPhoto(samplePhoto());
    await putPhoto(samplePhoto());
    expect(mocks.files.size).toBe(2);
  });

  it('gives back nothing that was changed', async () => {
    const bytes = new Uint8Array(samplePhoto());
    const key = `${WS}/.tuturuuu/vision/made-up.webp`;
    mocks.files.set(`workspaces/${key}`, new Uint8Array(bytes.length));
    mocks.answers.vision_read_photo = ok({
      object_key: key,
      sha256: 'a'.repeat(64),
      size: bytes.length,
    });
    const back = await READ_PHOTO(request('GET', `/photos/${BOARD}`), {
      params: Promise.resolve({ wsId: WS, photoId: BOARD }),
    });
    expect(await said(back)).toEqual([503, 'try_again']);
  });
});

describe('free space', () => {
  it('counts files with another provider', async () => {
    mocks.provider = 'r2';
    expect(await (await room()).json()).toEqual({ free_bytes: 5 });
    expect(mocks.calls.at(-1)?.args.p_elsewhere).toBe(777);
  });

  it('never guesses when it cannot be read', async () => {
    mocks.provider = 'broken';
    expect(await said(await room())).toEqual([503, 'try_again']);
    expect(await said(await putPhoto(samplePhoto()))).toEqual([
      503,
      'try_again',
    ]);
    expect(names()).not.toContain('vision_reserve_photo');
  });
});
