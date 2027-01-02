// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readMessage } from './parent-message';
import type { Parent } from './parent-responses';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), sign: vi.fn() }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ schema: () => ({ rpc: mocks.rpc }) }),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageSignedReadUrl: mocks.sign,
}));

const id = '01000000-0000-4000-8000-000000000009';
const parent = {
  id: '01000000-0000-4000-8000-000000000001',
  partner: 'easy',
} as unknown as Parent;
const content = {
  type: 'doc',
  content: [
    {
      type: 'media',
      attrs: { mediaId: id, kind: 'image', width: 8, height: 6 },
    },
  ],
};
const message = {
  id,
  createdAt: '2026-12-24T01:00:00+00:00',
  title: 'Trip',
  body: '[Hình ảnh]',
  content,
  wsId: '00000000-0000-0000-0000-000000000000',
  media: [{ id, kind: 'image', path: `.tuturuuu/parent-messages/${id}.jpg` }],
};
const read = (noticeId = id) =>
  readMessage(new NextRequest('https://example.test/api'), parent, {
    noticeId,
  });

describe('one message of the parent app', () => {
  beforeEach(() => {
    mocks.rpc.mockReset().mockResolvedValue({ data: { message }, error: null });
    mocks.sign.mockReset().mockResolvedValue('https://files.example.test/a');
  });

  it('gives the verified parent the message and links to its files', async () => {
    const response = await read();
    const { media: _, wsId: __, ...words } = message;
    expect(await response.json()).toEqual({
      message: {
        ...words,
        media: [{ id, kind: 'image', url: 'https://files.example.test/a' }],
      },
    });
    expect(mocks.rpc).toHaveBeenCalledWith('read_partner_parent_message', {
      p_partner: 'easy',
      p_parent_id: parent.id,
      p_notice_id: id,
    });
    expect(mocks.sign).toHaveBeenCalledWith(
      message.wsId,
      message.media[0]?.path,
      { expiresIn: 3600 }
    );
  });

  it('signs nothing for a message the parent cannot see', async () => {
    mocks.rpc.mockResolvedValue({ data: { message: null }, error: null });
    expect((await read()).status).toBe(404);
    expect((await read('x')).status).toBe(404);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('refuses a file outside the folder of messages', async () => {
    const media = [{ id, kind: 'image', path: 'private/a.jpg' }];
    mocks.rpc.mockResolvedValue({
      data: { message: { ...message, media } },
      error: null,
    });
    await expect(read()).rejects.toThrow();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('keeps the words when a file cannot be reached or read', async () => {
    mocks.sign.mockRejectedValue(new Error('synthetic'));
    mocks.rpc.mockResolvedValue({
      data: { message: { ...message, content: { type: 'later' } } },
      error: null,
    });
    expect(await (await read()).json()).toMatchObject({
      message: { body: '[Hình ảnh]', content: null, media: [] },
    });
  });

  it('is unavailable before the migration', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    expect((await read()).status).toBe(503);
  });
});
