import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as openFromEmail } from '@/app/api/email/post-media/[mediaId]/route';
import { createPostEmailMediaUrl } from '@/lib/post-email-media';
import { handlePostMedia, type PostMediaAction } from './post-media';

type Row = Record<string, unknown>;
const mocks = vi.hoisted(() => ({
  extras: true,
  getPermissions: vi.fn(),
  rows: [] as Record<string, unknown>[],
  head: vi.fn(),
  info: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return mocks.extras;
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('next/server', async (original) => ({
  ...(await original<object>()),
  connection: async () => undefined,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-head', () => ({
  readWorkspaceStorageObjectHead: mocks.head,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageSignedReadUrl: mocks.sign,
  createWorkspaceStorageUploadPayload: mocks.upload,
  deleteWorkspaceStorageObjectByPath: mocks.remove,
  getWorkspaceStorageObjectMetadataForProvider: mocks.info,
  resolveWorkspaceStorageProvider: async () => ({ provider: 'supabase' }),
  WorkspaceStorageError: class extends Error {},
}));

/** The table in memory, with only the query calls this API makes. */
function table() {
  let change: ((found: Row[]) => void) | undefined;
  let counting = false;
  const tests: ((row: Row) => boolean)[] = [];
  const run = () => {
    const found = mocks.rows.filter((row) => tests.every((test) => test(row)));
    change?.(found);
    return { data: found, count: counting ? found.length : null, error: null };
  };
  const where = (test: (row: Row) => boolean) => {
    tests.push(test);
    return query;
  };
  const query = {
    select: (_: string, options?: { head?: boolean }) => {
      counting = options?.head === true;
      return query;
    },
    insert: async (row: Row) => {
      mocks.rows.push({
        ready_at: null,
        used_at: null,
        removing_at: null,
        ...row,
      });
      return { error: null };
    },
    update: (patch: Row) => {
      change = (found) => found.forEach((row) => Object.assign(row, patch));
      return query;
    },
    delete: () => {
      change = (found) => {
        mocks.rows = mocks.rows.filter((row) => !found.includes(row));
      };
      return query;
    },
    eq: (key: string, value: unknown) => where((row) => row[key] === value),
    is: (key: string, value: unknown) => where((row) => row[key] === value),
    not: (key: string, _: string, value: unknown) =>
      where((row) => row[key] !== value),
    in: (key: string, values: unknown[]) =>
      where((row) => values.includes(row[key])),
    lt: (key: string, value: string) =>
      where((row) => String(row[key]) < value),
    order: () => query,
    limit: () => query,
    maybeSingle: async () => {
      const { data } = run();
      return { data: data[0] ?? null, error: null };
    },
    // biome-ignore lint/suspicious/noThenProperty: Supabase queries are awaited.
    then: (done: (value: unknown) => void) => done(run()),
  };
  return query;
}
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ from: table }) }),
}));

const wsId = '7b000000-0000-4000-8000-000000000001';
const staff = { id: '7b000000-0000-4000-8000-000000000002', email: null };
const id = '7b000000-0000-4000-8000-000000000003';
const now = '2027-01-02T00:00:00.000Z';
const row = (change: Row = {}): Row => ({
  id,
  ws_id: wsId,
  path: `.tuturuuu/class-posts/${id}.jpg`,
  mime: 'image/jpeg',
  size_bytes: 9,
  created_at: now,
  ready_at: null,
  used_at: null,
  removing_at: null,
  ...change,
});
const allow = (...granted: string[]) =>
  mocks.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });
const call = (action: PostMediaAction, body?: unknown) =>
  handlePostMedia(
    new Request(
      `https://example.test/x${action.type === 'read' ? `?ids=${id}` : ''}`,
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
    ),
    staff,
    'route-ws',
    action
  );
const image = { kind: 'image', type: 'image/jpeg', size: 9 };

describe('files of class posts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
    mocks.extras = true;
    mocks.rows = [];
    mocks.sign.mockResolvedValue('https://files.example.test/a');
    mocks.upload.mockResolvedValue({ signedUrl: 'https://up.example.test/a' });
    mocks.info.mockResolvedValue({ size: 9, contentType: 'image/jpeg' });
    mocks.head.mockResolvedValue(Uint8Array.of(0xff, 0xd8, 0xff));
    allow('update_user_groups_posts', 'view_user_groups_posts');
  });

  it('shows a file only after the stored bytes were checked', async () => {
    const started = await call({ type: 'start' }, image);
    expect(started.status).toBe(201);
    const { id: mediaId } = await started.json();
    expect(mocks.rows).toMatchObject([
      { id: mediaId, ws_id: wsId, uploaded_by: staff.id, ready_at: null },
    ]);
    mocks.rows[0]!.id = id;
    expect(await (await call({ type: 'read' })).json()).toEqual({ media: [] });
    expect((await call({ type: 'finish', mediaId: id })).status).toBe(200);
    expect(await (await call({ type: 'read' })).json()).toEqual({
      media: [{ id, url: 'https://files.example.test/a' }],
    });
  });

  it('removes a file that is not what was promised', async () => {
    mocks.rows = [row()];
    mocks.head.mockResolvedValue(new TextEncoder().encode('<script>'));
    expect((await call({ type: 'finish', mediaId: id })).status).toBe(400);
    expect(mocks.remove).toHaveBeenCalledOnce();
    expect(mocks.rows).toEqual([]);
  });

  it('asks for the right permission and stays closed with the feature', async () => {
    mocks.rows = [row({ ready_at: now })];
    allow('view_user_groups_posts');
    expect((await call({ type: 'read' })).status).toBe(200);
    expect((await call({ type: 'start' }, image)).status).toBe(403);
    allow('approve_posts');
    expect((await call({ type: 'read' })).status).toBe(200);
    allow('manage_users');
    expect((await call({ type: 'read' })).status).toBe(403);
    expect((await call({ type: 'finish', mediaId: id })).status).toBe(403);
    allow('create_user_groups_posts');
    expect((await call({ type: 'start' }, image)).status).toBe(201);
    mocks.extras = false;
    expect((await call({ type: 'start' }, image)).status).toBe(404);
  });

  it('never reaches the files of another workspace', async () => {
    mocks.rows = [row({ ready_at: now, ws_id: 'other' })];
    expect(await (await call({ type: 'read' })).json()).toEqual({ media: [] });
    expect((await call({ type: 'finish', mediaId: id })).status).toBe(404);
  });

  it('clears old files no post uses, and keeps every used one', async () => {
    const old = '2026-12-30T00:00:00.000Z';
    mocks.rows = [
      row({ id: 'unused', created_at: old }),
      row({ id: 'used', created_at: old, used_at: old }),
      row({ id: 'recent' }),
    ];
    await call({ type: 'start' }, image);
    expect(mocks.remove).toHaveBeenCalledOnce();
    expect(mocks.rows.map((entry) => entry.id).slice(0, 2)).toEqual([
      'used',
      'recent',
    ]);
  });

  it('stops at 300 unused files', async () => {
    mocks.rows = Array.from({ length: 300 }, (_, n) => row({ id: `${n}` }));
    expect((await call({ type: 'start' }, image)).status).toBe(429);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each([
    { ...image, size: 10 * 1024 * 1024 + 1 },
    { ...image, type: 'image/svg+xml' },
    { ...image, kind: 'video' },
  ])('refuses to upload %o', async (body) => {
    expect((await call({ type: 'start' }, body)).status).toBe(400);
  });

  describe('opened from an email', () => {
    const open = (url: string) =>
      openFromEmail(new Request(url), {
        params: Promise.resolve({
          mediaId: new URL(url).pathname.split('/').at(-1) ?? '',
        }),
      });

    it('needs the signature of that file and a post that uses it', async () => {
      mocks.rows = [row({ ready_at: now, used_at: now })];
      const url = createPostEmailMediaUrl(id);
      const answer = await open(url);
      expect(answer.status).toBe(302);
      expect(answer.headers.get('location')).toBe(
        'https://files.example.test/a'
      );
      expect((await open(url.replace(/.$/u, ''))).status).toBe(404);
      expect((await open(url.split('?')[0]!)).status).toBe(404);
      const another = url.replace(id, id.replace(/3$/u, '4'));
      expect((await open(another)).status).toBe(404);
      mocks.rows = [row({ ready_at: now })];
      expect((await open(url)).status).toBe(404);
    });
  });
});
