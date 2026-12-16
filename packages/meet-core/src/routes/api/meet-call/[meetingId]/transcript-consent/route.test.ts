import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  available: vi.fn(),
  room: vi.fn(),
  extras: vi.fn(),
  selfChoice: vi.fn(),
  record: vi.fn(),
  begin: vi.fn(),
  settle: vi.fn(),
  rpc: vi.fn(),
  session: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock(
  '../../../../../features/meeting-ai/server/room-consent-revision',
  () => ({
    beginMeetRoomWithdrawal: (...args: unknown[]) => f.begin(...args),
    settleMeetRoomWithdrawal: (...args: unknown[]) => f.settle(...args),
    recordMeetRoomConsentRevision: f.record,
  })
);
/** A database whose every call hangs until it is aborted, and then later. */
const hanging = () => ({ abortSignal: () => new Promise(() => {}) });
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: f.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: f.session }),
          is: () => ({
            abortSignal: () => ({ maybeSingle: hanging().abortSignal }),
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock(
  '../../../../../features/meeting-ai/server/transcription-availability',
  () => ({ readMeetTranscriptionAvailability: f.available })
);
vi.mock('../../../../../features/meeting-ai/server/self-v1-controls', () => ({
  consentViewExtras: f.extras,
  selfModeConsentChoice: f.selfChoice,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
const guestAccess = {
  user: { id: 'guest' },
  guest: true,
  meeting: { id: 'room', ws_id: 'ws' },
};
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: f.room,
  guestPollRoomRoute: async (
    _request: Request,
    _id: string,
    run: (access: unknown) => Promise<unknown>
  ) => {
    // Like the real route wrapper, a returned Response passes through.
    const result = await run(guestAccess);
    return result instanceof Response ? result : Response.json(result);
  },
}));

import { MEET_TRANSCRIPT_NOTICE_VERSION as version } from '@tuturuuu/realtime/meet';
import { GET, POST } from './route';

const params = { params: Promise.resolve({ meetingId: 'room' }) };
const post = (body: unknown) =>
  POST(
    new Request('https://meet.test/transcript-consent', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    params
  );
const read = {
  version,
  choice: null,
  fence: { ready: false, pending: 1, declined: 0, admitted: 1 },
  active: false,
  activeSince: null,
};

const roomMode = {
  mode: 'room',
  perSpeakerAvailable: false,
  session: null,
  canManageMode: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  f.available.mockResolvedValue({ available: true });
  f.room.mockResolvedValue(read);
  f.extras.mockResolvedValue(roomMode);
  f.selfChoice.mockResolvedValue(null);
  f.record.mockResolvedValue(undefined);
});

it('reports the unavailable reason without touching the room', async () => {
  f.available.mockResolvedValue({ available: false, reason: 'audience' });
  const response = await GET(new Request('https://meet.test/x'), params);
  expect(await response.json()).toEqual({
    available: false,
    reason: 'audience',
  });
  expect(f.available).toHaveBeenCalledWith('ws');
  expect(f.room).not.toHaveBeenCalled();
});

it('never forwards the room outbox to the browser', async () => {
  const pending = [
    { sessionId: 's', accountId: 'other', seq: 2, kind: 'revoke' },
  ];
  f.room.mockResolvedValue({ ...read, pending });
  const got = await (
    await GET(new Request('https://meet.test/x'), params)
  ).json();
  expect(got).not.toHaveProperty('pending');
  const posted = await (await post({ choice: 'decline', version })).json();
  expect(posted).not.toHaveProperty('pending');
});

it('reads only the caller view, guests included', async () => {
  const response = await GET(new Request('https://meet.test/x'), params);
  expect(await response.json()).toEqual({
    available: true,
    ...read,
    ...roomMode,
  });
  expect(f.room).toHaveBeenCalledWith(guestAccess, {
    action: 'transcript.consent.read',
  });
});

it('reports Off to participants when a failed finish left a stale room marker', async () => {
  const session = { sessionId: 'stopped', protocol: 'legacy', generation: 0 };
  f.room.mockResolvedValue({
    ...read,
    active: true,
    choice: 'allow',
    session,
    fence: { ready: true, pending: 0, declined: 0, admitted: 1 },
  });
  f.session.mockResolvedValue({
    data: { ended_at: new Date().toISOString() },
    error: null,
  });
  const response = await GET(new Request('https://meet.test/x'), params);
  expect(await response.json()).toMatchObject({
    active: false,
    choice: null,
    session: null,
    stoppedSessionId: 'stopped',
  });
});

it('adds the per-speaker session for the caller', async () => {
  const self = {
    mode: 'self',
    perSpeakerAvailable: true,
    session: { sessionId: 's', protocol: 'self_v1' },
    canManageMode: false,
  };
  f.extras.mockResolvedValue(self);
  const response = await GET(new Request('https://meet.test/x'), params);
  expect(await response.json()).toEqual({ available: true, ...read, ...self });
  expect(f.extras).toHaveBeenCalledWith(guestAccess, read);
});

it('gives the per-speaker choice result while the room is in self mode', async () => {
  f.selfChoice.mockResolvedValue(
    Response.json({ available: true, choice: 'allow', mode: 'self' })
  );
  const response = await post({ choice: 'allow', version });
  expect(await response.json()).toEqual({
    available: true,
    choice: 'allow',
    mode: 'self',
  });
  expect(f.selfChoice).toHaveBeenCalledWith(
    expect.any(Request),
    guestAccess,
    'allow'
  );
  expect(f.available).not.toHaveBeenCalled();
  expect(f.room).not.toHaveBeenCalled();
});

it('records only the caller choice for the current notice', async () => {
  await post({ choice: 'allow', version });
  expect(f.room).toHaveBeenCalledWith(expect.anything(), {
    action: 'transcript.consent.choice',
    choice: 'allow',
    version,
  });
  for (const body of [
    { choice: 'allow', version: 'old' },
    { choice: 'allow', version, accountId: 'someone-else' },
    { choice: 'continue', version },
  ])
    await expect(post(body)).rejects.toMatchObject({ status: 400 });
});

it('always lets a participant decline, but Allow needs the transcript available', async () => {
  f.available.mockResolvedValue({ available: false, reason: 'disabled' });
  await expect(post({ choice: 'allow', version })).rejects.toMatchObject({
    status: 403,
  });
  await post({ choice: 'decline', version });
  expect(f.room).toHaveBeenCalledWith(expect.anything(), {
    action: 'transcript.consent.choice',
    choice: 'decline',
    version,
  });
});

it('records the room revision after a Decline even when the fence failed', async () => {
  f.begin.mockResolvedValue(null);
  f.room.mockResolvedValue({ ...read, choice: 'decline', captureRevision: 6 });
  const response = await post({ choice: 'decline', version });
  expect(response.status).toBe(200);
  expect(f.settle).toHaveBeenCalledExactlyOnceWith({
    meetingId: 'room',
    fence: null,
    revision: 6,
  });
  expect(f.settle.mock.invocationCallOrder[0]).toBeGreaterThan(
    f.room.mock.invocationCallOrder[0]!
  );
  expect(f.record).not.toHaveBeenCalled();
});

it('passes the fenced sessions to the settle step', async () => {
  f.begin.mockResolvedValue(['session']);
  f.room.mockResolvedValue({ ...read, choice: 'decline', captureRevision: 6 });
  await post({ choice: 'decline', version });
  expect(f.settle).toHaveBeenCalledExactlyOnceWith({
    meetingId: 'room',
    fence: ['session'],
    revision: 6,
  });
});

it('records the room revision from an Allow without a withdrawal', async () => {
  f.room.mockResolvedValue({ ...read, choice: 'allow', captureRevision: 7 });
  const response = await post({ choice: 'allow', version });
  expect(response.status).toBe(200);
  expect(f.record).toHaveBeenCalledExactlyOnceWith({
    meetingId: 'room',
    revision: 7,
  });
  expect(f.settle).not.toHaveBeenCalled();
});

it('closes legacy transcript completion before the room records a Decline', async () => {
  await post({ choice: 'decline', version });
  expect(f.begin).toHaveBeenCalledExactlyOnceWith('room');
  expect(f.begin.mock.invocationCallOrder[0]).toBeLessThan(
    f.room.mock.invocationCallOrder[0]!
  );
  f.begin.mockClear();
  await post({ choice: 'allow', version });
  expect(f.begin).not.toHaveBeenCalled();
});

it('still reaches the room when every database call hangs', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../../features/meeting-ai/server/room-consent-revision')
  >('../../../../../features/meeting-ai/server/room-consent-revision');
  f.begin.mockImplementation(actual.beginMeetRoomWithdrawal);
  f.settle.mockImplementation(actual.settleMeetRoomWithdrawal);
  f.rpc.mockImplementation(hanging);
  f.room.mockResolvedValue({ ...read, choice: 'decline', captureRevision: 6 });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers();
  try {
    let status = 0;
    const done = post({ choice: 'decline', version }).then((response) => {
      status = response.status;
    });
    // The fence is abandoned within its three-second budget.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(f.room).toHaveBeenCalledWith(expect.anything(), {
      action: 'transcript.consent.choice',
      choice: 'decline',
      version,
    });
    expect(status).toBe(0);
    // Nothing was recorded, so the Decline waits out the commit window.
    await vi.advanceTimersByTimeAsync(3_000 + 12_000);
    await done;
    expect(status).toBe(200);
    expect(warn).toHaveBeenCalledWith(
      '[meet-ai] room withdrawal fence was not recorded',
      { code: 'timeout' }
    );
  } finally {
    vi.useRealTimers();
    warn.mockRestore();
  }
});

it('fences a per-speaker Decline, since a legacy session may still be open', async () => {
  f.begin.mockResolvedValue(null);
  f.selfChoice.mockImplementation(async () =>
    Response.json({ available: true, choice: 'decline', captureRevision: 9 })
  );
  const response = await post({ choice: 'decline', version });
  expect(await response.json()).toMatchObject({ captureRevision: 9 });
  expect(f.begin).toHaveBeenCalledExactlyOnceWith('room');
  expect(f.begin.mock.invocationCallOrder[0]).toBeLessThan(
    f.selfChoice.mock.invocationCallOrder[0]!
  );
  expect(f.settle).toHaveBeenCalledExactlyOnceWith({
    meetingId: 'room',
    fence: null,
    revision: 9,
  });
  expect(f.settle.mock.invocationCallOrder[0]).toBeGreaterThan(
    f.selfChoice.mock.invocationCallOrder[0]!
  );
  expect(f.room).not.toHaveBeenCalled();
});

it('does not fence a per-speaker Allow', async () => {
  f.selfChoice.mockImplementation(async () =>
    Response.json({ error: 'evidence required' }, { status: 409 })
  );
  await post({ choice: 'allow', version });
  expect(f.begin).not.toHaveBeenCalled();
  expect(f.settle).not.toHaveBeenCalled();
});
