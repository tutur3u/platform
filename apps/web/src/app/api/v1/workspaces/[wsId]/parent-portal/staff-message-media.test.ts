import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleStaffMessageMedia,
  type StaffMediaAction,
} from './staff-message-media';

const mocks = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  rpc: vi.fn(),
  head: vi.fn(),
  info: vi.fn(),
  remove: vi.fn(),
  sign: vi.fn(),
  upload: vi.fn(),
  StorageError: class extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/users-core/lib/education-extras', () => ({
  CONTACTS_EDUCATION_EXTRAS: true,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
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
  WorkspaceStorageError: mocks.StorageError,
}));

const wsId = '7a000000-0000-4000-8000-000000000001';
const staff = { id: '7a000000-0000-4000-8000-000000000002', email: null };
const id = '7a000000-0000-4000-8000-000000000003';
const path = `.tuturuuu/parent-messages/${id}.jpg`;
const row = {
  id,
  kind: 'image',
  path,
  mime: 'image/jpeg',
  size: 9,
  ready: false,
};
const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0);
const portal = ['manage_users', 'view_users_private_info', 'view_invoices'];
const start = { type: 'start' } as const;
const finish = { type: 'finish', mediaId: id } as const;
const read = { type: 'read' } as const;

const allow = (granted: string[]) =>
  mocks.getPermissions.mockResolvedValue({
    wsId,
    containsPermission: (permission: string) => granted.includes(permission),
  });
const call = (action: StaffMediaAction, body?: unknown) =>
  handleStaffMessageMedia(
    new Request(
      `https://example.test/x${action.type === 'read' ? `?ids=${id}` : ''}`,
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
    ),
    staff,
    'route-ws',
    action,
    async () => mocks.rpc
  );
const called = () => mocks.rpc.mock.calls.map(([fn]) => fn);

describe('files of messages', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    allow(portal);
    mocks.sign.mockResolvedValue('https://files.example.test/a');
    mocks.upload.mockResolvedValue({
      signedUrl: 'https://up.test',
      token: 't',
    });
    mocks.info.mockResolvedValue({ size: 9, contentType: 'image/jpeg' });
    mocks.head.mockResolvedValue(jpeg);
    mocks.rpc.mockImplementation(async (fn: string) => ({
      data: fn.endsWith('start_media')
        ? { stale: [] }
        : fn.endsWith('read_media')
          ? { media: [row] }
          : null,
      error: null,
    }));
  });

  it.each([start, finish, read])(
    '$type needs the portal permissions',
    async (action) => {
      for (const missing of portal) {
        allow(portal.filter((permission) => permission !== missing));
        expect((await call(action)).status).toBe(403);
      }
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.sign).not.toHaveBeenCalled();
    }
  );

  it('gives a link for one new file in the folder of messages', async () => {
    const response = await call(start, {
      kind: 'video',
      type: 'video/mp4',
      size: 104857600,
    });
    expect(response.status).toBe(201);
    const answer = await response.json();
    expect(answer).toEqual({
      id: expect.any(String),
      signedUrl: 'https://up.test',
      token: 't',
      contentType: 'video/mp4',
    });
    expect(mocks.rpc).toHaveBeenCalledWith('staff_parent_portal_start_media', {
      p_partner: 'easy',
      p_ws_id: wsId,
      p_actor: staff.id,
      p_id: answer.id,
      p_kind: 'video',
      p_path: `.tuturuuu/parent-messages/${answer.id}.mp4`,
      p_mime: 'video/mp4',
      p_size: 104857600,
    });
    expect(mocks.upload).toHaveBeenCalledWith(wsId, `${answer.id}.mp4`, {
      path: '.tuturuuu/parent-messages',
      contentType: 'video/mp4',
      size: 104857600,
      upsert: false,
    });
  });

  it.each([
    ['SVG', { kind: 'image', type: 'image/svg+xml', size: 1 }],
    ['a large image', { kind: 'image', type: 'image/png', size: 10485761 }],
    ['a large video', { kind: 'video', type: 'video/mp4', size: 104857601 }],
    ['a video as an image', { kind: 'image', type: 'video/mp4', size: 1 }],
    ['an empty file', { kind: 'image', type: 'image/png', size: 0 }],
    ['a chosen path', { kind: 'image', type: 'image/png', size: 1, path }],
  ])('refuses %s', async (_, body) => {
    expect((await call(start, body)).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('deletes old unused files, and forgets only what is deleted', async () => {
    const [gone, kept] = [id, staff.id].map((entry) => ({
      id: entry,
      path: `.tuturuuu/parent-messages/${entry}.jpg`,
    }));
    mocks.rpc.mockResolvedValueOnce({
      data: { stale: [gone, kept] },
      error: null,
    });
    mocks.remove
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('synthetic'));
    const logged = vi.spyOn(console, 'error').mockReturnValue();
    const body = { kind: 'image', type: 'image/png', size: 1 };
    expect((await call(start, body)).status).toBe(201);
    expect(logged).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'staff_parent_portal_forget_media',
      { p_partner: 'easy', p_ws_id: wsId, p_ids: [id] }
    );
  });

  it('accepts an uploaded file once it is what was announced', async () => {
    expect(await (await call(finish)).json()).toEqual({
      id,
      url: 'https://files.example.test/a',
    });
    expect(called()).toEqual([
      'staff_parent_portal_read_media',
      'staff_parent_portal_finish_media',
    ]);
  });

  it.each([
    [
      'another size',
      () =>
        mocks.info.mockResolvedValue({ size: 10, contentType: 'image/jpeg' }),
    ],
    [
      'another type',
      () => mocks.info.mockResolvedValue({ size: 9, contentType: 'text/html' }),
    ],
    [
      'other bytes',
      () =>
        mocks.head.mockResolvedValue(new TextEncoder().encode('<html><body>')),
    ],
  ])('deletes an upload with %s', async (_, arrange) => {
    arrange();
    const response = await call(finish);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'media_invalid' });
    expect(mocks.remove).toHaveBeenCalledWith(wsId, path);
    expect(called()).not.toContain('staff_parent_portal_finish_media');
  });

  it('finds no file that was never uploaded or is of another workspace', async () => {
    mocks.info.mockRejectedValue(new mocks.StorageError('none', 404));
    expect((await call(finish)).status).toBe(404);
    mocks.rpc.mockResolvedValue({ data: { media: [] }, error: null });
    expect((await call(finish)).status).toBe(404);
    expect((await call({ type: 'finish', mediaId: 'x' })).status).toBe(404);
  });

  it('links checked files only', async () => {
    expect(await (await call(read)).json()).toEqual({ media: [] });
    mocks.rpc.mockResolvedValue({
      data: { media: [{ ...row, ready: true }] },
      error: null,
    });
    expect(await (await call(read)).json()).toEqual({
      media: [{ id, url: 'https://files.example.test/a' }],
    });
  });

  it('says when the storage is full', async () => {
    mocks.upload.mockRejectedValue(new mocks.StorageError('full', 413));
    const body = { kind: 'image', type: 'image/png', size: 1 };
    const response = await call(start, body);
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'storage_full' });
  });
});
