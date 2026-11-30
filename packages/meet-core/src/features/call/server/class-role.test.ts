import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const roomStatus = vi.hoisted(() => vi.fn());
vi.mock('./room-service', () => ({ callRoomService: roomStatus }));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  }
  return { MeetCallAccessError };
});

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { canViewMeetAttendance, resolveMeetClassRole } from './class-role';

const access = {
  isHost: false,
  canReadWorkspace: true,
  user: { id: 'user' },
  meeting: { ws_id: 'workspace' },
} as unknown as Parameters<typeof resolveMeetClassRole>[0];

it('keeps guests from seeing attendance', () => {
  expect(
    canViewMeetAttendance({ isHost: true, canReadWorkspace: false }, false)
  ).toBe(true);
  expect(
    canViewMeetAttendance({ isHost: false, canReadWorkspace: true }, true)
  ).toBe(true);
  expect(
    canViewMeetAttendance({ isHost: false, canReadWorkspace: true }, false)
  ).toBe(false);
  expect(
    canViewMeetAttendance({ isHost: false, canReadWorkspace: false }, true)
  ).toBe(false);
});

it('takes the co-host role from the room admins the creator assigned', async () => {
  roomStatus.mockReset();
  roomStatus.mockResolvedValueOnce({ roomAdmin: true });
  await expect(resolveMeetClassRole(access)).resolves.toEqual({
    coHost: true,
    participantKind: 'member',
  });
  expect(roomStatus).toHaveBeenCalledWith(
    access,
    { action: 'room.admin.status' },
    { retryRead: true }
  );
  // A workspace admin the creator did not assign is not a co-host.
  roomStatus.mockResolvedValueOnce({ roomAdmin: false });
  await expect(resolveMeetClassRole(access)).resolves.toEqual({
    coHost: false,
    participantKind: 'member',
  });
  await expect(
    resolveMeetClassRole({ ...access, canReadWorkspace: false })
  ).resolves.toEqual({ coHost: false, participantKind: 'guest' });
  await expect(
    resolveMeetClassRole({ ...access, isHost: true })
  ).resolves.toEqual({ coHost: false, participantKind: 'member' });
  expect(roomStatus).toHaveBeenCalledTimes(2);
});

it('never grants a join token the co-host role outside an event room', async () => {
  roomStatus.mockReset();
  await expect(resolveMeetClassRole(access, { mint: true })).resolves.toEqual({
    coHost: false,
    participantKind: 'member',
  });
  expect(roomStatus).not.toHaveBeenCalled();
});

it('keeps event room co-hosts from the room record', async () => {
  roomStatus.mockReset();
  const eventRoom = { co_host_ids: ['user'] } as never;
  await expect(
    resolveMeetClassRole({ ...access, eventRoom }, { mint: true })
  ).resolves.toEqual({ coHost: true, participantKind: 'member' });
  expect(roomStatus).not.toHaveBeenCalled();
});

it('fails closed when the room cannot answer', async () => {
  roomStatus.mockReset();
  roomStatus.mockRejectedValueOnce(new Error('down'));
  await expect(resolveMeetClassRole(access)).resolves.toEqual({
    coHost: false,
    participantKind: 'member',
  });
  roomStatus.mockRejectedValueOnce(new Error('down'));
  await expect(
    resolveMeetClassRole(access, { required: true })
  ).rejects.toBeInstanceOf(MeetCallAccessError);
});
