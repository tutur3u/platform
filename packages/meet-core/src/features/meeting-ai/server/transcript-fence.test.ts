import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  publish: vi.fn(),
  room: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('./room-consent-revision', () => ({
  publishMeetRoomConsentRevision: mocks.publish,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('../../call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
}));
vi.mock('../../call/server/room-service', () => ({
  callRoomService: mocks.room,
}));

import {
  recordMeetTranscriptSession,
  requireMeetNotesSources,
  requireMeetTranscriptFence,
} from './transcript-fence';

const host = '00000000-0000-4000-8000-0000000000aa';
const guest = '00000000-0000-4000-8000-0000000000cc';
const sessionId = '00000000-0000-4000-8000-0000000000dd';
const room = { user: { id: host } };
const fence = (
  ready: boolean,
  sourcesAllowed?: boolean,
  sessionActive = true
) => ({
  fence: { ready, pending: ready ? 0 : 1, declined: 0, admitted: 2 },
  sourcesAllowed,
  sessionActive,
  captureGrant: { revision: 3 },
});
const require_ = () =>
  requireMeetTranscriptFence({
    meetingId: 'meeting',
    actorId: host,
    sessionId,
    captureRevision: 3,
    sourceAccountIds: [host, guest, guest],
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.access.mockResolvedValue(room);
  mocks.publish.mockResolvedValue('noted');
});

it('admits only when everyone and every chunk source allows', async () => {
  mocks.room.mockResolvedValue(fence(true, true));
  await expect(require_()).resolves.toBe(3);
  expect(mocks.room).toHaveBeenCalledWith(room, {
    action: 'transcript.consent.read',
    accounts: [host, guest],
    captureRevision: 3,
    sessionId,
  });
  for (const view of [fence(false, true), fence(true, false), fence(true)]) {
    mocks.room.mockResolvedValue(view);
    await expect(require_()).rejects.toMatchObject({
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    });
  }
});

it('refuses when the host left the room or the account changed', async () => {
  mocks.room.mockRejectedValue(Object.assign(new Error('x'), { status: 403 }));
  await expect(require_()).rejects.toMatchObject({ status: 409 });
  mocks.access.mockResolvedValue({ user: { id: guest } });
  await expect(require_()).rejects.toMatchObject({ status: 409 });
});

it('refuses with a retryable 503 when the room is unavailable', async () => {
  mocks.room.mockRejectedValue(Object.assign(new Error('x'), { status: 502 }));
  await expect(require_()).rejects.toMatchObject({ status: 503 });
});

it('reports an unavailable room on both start and stop', async () => {
  mocks.room.mockRejectedValue(Object.assign(new Error('x'), { status: 503 }));
  await expect(
    recordMeetTranscriptSession({
      meetingId: 'meeting',
      actorId: host,
      sessionId,
      active: true,
    })
  ).rejects.toMatchObject({ status: 503 });
  await expect(
    recordMeetTranscriptSession({
      meetingId: 'meeting',
      actorId: host,
      sessionId,
      active: false,
    })
  ).rejects.toMatchObject({ status: 503 });
});

it('refuses a chunk whose session is not the room’s running recording', async () => {
  mocks.room.mockResolvedValue({});
  await expect(require_()).rejects.toMatchObject({ status: 409 });
  mocks.room.mockResolvedValue(fence(true, true, false));
  await expect(require_()).rejects.toMatchObject({
    status: 409,
    message: 'Transcription has ended',
  });
});

it('pauses instead of ending while the room records the session but the host is reconnecting', async () => {
  mocks.room.mockResolvedValue({
    ...fence(true, true, false),
    sessionRecorded: true,
  });
  await expect(require_()).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  mocks.room.mockResolvedValue({
    ...fence(true, true, false),
    sessionRecorded: false,
  });
  await expect(require_()).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_NOT_ACTIVE',
  });
});

it('refuses previously captured audio after consent recovers on a new revision', async () => {
  mocks.room.mockResolvedValue({
    ...fence(true, true),
    captureGrant: { revision: 4 },
  });
  await expect(require_()).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
});

it('records the view capture revision before any refusal', async () => {
  mocks.room.mockResolvedValue({ ...fence(true, true), captureRevision: 3 });
  await expect(require_()).resolves.toBe(3);
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith({
    sessionId,
    revision: 3,
  });
  mocks.publish.mockClear();
  mocks.room.mockResolvedValue({
    ...fence(false, true),
    captureRevision: 9,
  });
  await expect(require_()).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  expect(mocks.publish).toHaveBeenCalledExactlyOnceWith({
    sessionId,
    revision: 9,
  });
});

describe('transcript-derived notes sources', () => {
  const notes = (sourceAccountIds: string[]) =>
    requireMeetNotesSources({
      meetingId: 'meeting',
      actorId: host,
      sourceAccountIds,
    });

  it('asks the room about every attributed source, present or not', async () => {
    mocks.room.mockResolvedValue({ sourcesAllowed: true });
    await expect(notes([host, guest, guest])).resolves.toBeUndefined();
    expect(mocks.room).toHaveBeenCalledExactlyOnceWith(room, {
      action: 'transcript.consent.read',
      accounts: [host, guest],
      notes: true,
    });
  });

  it('refuses when any source or the room acceptance is not current', async () => {
    for (const view of [{ sourcesAllowed: false }, {}, null]) {
      mocks.room.mockResolvedValue(view);
      await expect(notes([guest])).rejects.toMatchObject({
        status: 409,
        code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
      });
    }
    mocks.room.mockRejectedValue(
      Object.assign(new Error('x'), { status: 403 })
    );
    await expect(notes([guest])).rejects.toMatchObject({
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    });
  });

  it('refuses an empty source list without asking the room', async () => {
    mocks.room.mockResolvedValue({ sourcesAllowed: true });
    await expect(notes([])).rejects.toMatchObject({
      status: 409,
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    });
    expect(mocks.room).not.toHaveBeenCalled();
  });

  it('checks a long roster in room-sized batches', async () => {
    mocks.room.mockResolvedValue({ sourcesAllowed: true });
    const ids = Array.from({ length: 300 }, () => crypto.randomUUID());
    await notes(ids);
    expect(
      mocks.room.mock.calls.map(([, command]) => command.accounts.length)
    ).toEqual([256, 44]);
  });
});
