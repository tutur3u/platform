import { beforeEach, expect, it, vi } from 'vitest';
import { signMeetServiceCredential } from '@tuturuuu/realtime/meet/service-credential';

const remove = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  deleteWorkspaceStorageObjectByPath: remove,
}));

import { deleteClaimedChatUploads } from './chat-upload-cleanup';

const secret = 'cleanup-test-secret';
const wsId = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const first = '10000000-0000-4000-8000-000000000001';
const second = '10000000-0000-4000-8000-000000000002';

function request(
  body: unknown,
  purpose: 'chat-upload-delete' | 'self-outbox' = 'chat-upload-delete',
  roomId = 'room'
) {
  const token = signMeetServiceCredential(
    {
      aud: 'meet-service',
      purpose,
      roomId,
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
});

it('acks only a key whose delete resolved', async () => {
  remove.mockImplementation(async (_wsId: string, path: string) => {
    if (path.endsWith('2.png')) throw new Error('still there');
    return { provider: 'r2' };
  });
  const acked = await deleteClaimedChatUploads(
    request({
      roomId: 'room',
      items: [
        {
          generation: first,
          path: 'Meet/m/Chat/a.1.png',
          storageWsId: wsId,
        },
        {
          generation: second,
          path: 'Meet/m/Chat/a.2.png',
          storageWsId: wsId,
        },
      ],
    })
  );
  expect(acked).toEqual([first]);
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
