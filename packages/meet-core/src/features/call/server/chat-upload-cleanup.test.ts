import { beforeEach, expect, it, vi } from 'vitest';
import { signMeetServiceCredential } from '@tuturuuu/realtime/meet/service-credential';

const remove = vi.hoisted(() => vi.fn());
const lookup = vi.hoisted(() => ({
  meeting: vi.fn(),
  workspace: vi.fn(),
}));

vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  deleteWorkspaceStorageObjectByPath: remove,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    from(table: string) {
      const result =
        table === 'workspace_meetings' ? lookup.meeting : lookup.workspace;
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: () => result(),
      };
      return chain;
    },
  }),
}));

import { deleteClaimedChatUploads } from './chat-upload-cleanup';

const secret = 'cleanup-test-secret';
const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const roomId = `${wsId}:${meetingId}`;
const uploadId = '44444444-4444-4444-8444-444444444444';
const first = '10000000-0000-4000-8000-000000000001';
const second = '10000000-0000-4000-8000-000000000002';

function chatPath(generation: string) {
  return `Meet/${meetingId}/Chat/${uploadId}.${generation}.png`;
}

function request(
  body: unknown,
  purpose: 'chat-upload-delete' | 'self-outbox' = 'chat-upload-delete',
  credentialRoom = roomId
) {
  const token = signMeetServiceCredential(
    {
      aud: 'meet-service',
      purpose,
      roomId: credentialRoom,
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    secret
  );
  return new Request(
    'https://meet.internal/api/meet-call/chat-upload-deletes',
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  );
}

beforeEach(() => {
  process.env.MEET_REALTIME_TOKEN_SECRET = secret;
  remove.mockReset();
  remove.mockResolvedValue({ provider: 'r2' });
  lookup.meeting.mockReset();
  lookup.workspace.mockReset();
  lookup.meeting.mockResolvedValue({
    data: { creator_id: 'creator' },
    error: null,
  });
  lookup.workspace.mockResolvedValue({
    data: { id: wsId, deleted: false },
    error: null,
  });
});

it('acks only a key whose delete resolved', async () => {
  remove.mockImplementation(async (_wsId: string, path: string) => {
    if (path.endsWith('2.png')) throw new Error('still there');
    return { provider: 'r2' };
  });
  const acked = await deleteClaimedChatUploads(
    request({
      roomId,
      items: [
        {
          generation: first,
          path: chatPath(first),
          storageWsId: wsId,
        },
        {
          generation: second,
          path: chatPath(second),
          storageWsId: wsId,
        },
        {
          generation: first,
          path: 'Meet/other/Chat/not-this-room.png',
          storageWsId: wsId,
        },
      ],
    })
  );
  expect(acked).toEqual([first]);
  expect(remove).not.toHaveBeenCalledWith(
    wsId,
    'Meet/other/Chat/not-this-room.png'
  );
});

it('does not delete a key for another meeting', async () => {
  const otherMeeting = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const foreign = `Meet/${otherMeeting}/Chat/${uploadId}.${first}.png`;
  const acked = await deleteClaimedChatUploads(
    request({
      roomId,
      items: [{ generation: first, path: foreign, storageWsId: wsId }],
    })
  );
  expect(acked).toEqual([]);
  expect(remove).not.toHaveBeenCalled();
});

it('does not delete a key whose generation is a different attempt', async () => {
  const foreign = chatPath(second);
  const acked = await deleteClaimedChatUploads(
    request({
      roomId,
      items: [{ generation: first, path: foreign, storageWsId: wsId }],
    })
  );
  expect(acked).toEqual([]);
  expect(remove).not.toHaveBeenCalled();
});

it('does not accept a case variant of the chat folder', async () => {
  const folded = `MEET/${meetingId}/CHAT/${uploadId}.${first}.png`;
  const acked = await deleteClaimedChatUploads(
    request({
      roomId,
      items: [{ generation: first, path: folded, storageWsId: wsId }],
    })
  );
  expect(acked).toEqual([]);
  expect(remove).not.toHaveBeenCalled();
});

it('does not delete a key in another workspace', async () => {
  await deleteClaimedChatUploads(
    request({
      roomId,
      items: [
        {
          generation: first,
          path: chatPath(first),
          storageWsId: '11111111-1111-4111-8111-111111111111',
        },
      ],
    })
  );
  expect(remove).not.toHaveBeenCalled();
});

it('refuses a credential that is not for this room', async () => {
  await expect(
    deleteClaimedChatUploads(
      request({ roomId: 'other', items: [] }, 'chat-upload-delete', 'room')
    )
  ).rejects.toMatchObject({ status: 403 });
  expect(remove).not.toHaveBeenCalled();
});

it('refuses another service purpose', async () => {
  await expect(
    deleteClaimedChatUploads(
      request({ roomId: 'room', items: [] }, 'self-outbox')
    )
  ).rejects.toMatchObject({ status: 401 });
});
