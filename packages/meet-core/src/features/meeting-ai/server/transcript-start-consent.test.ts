import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// The room client and the start fence run for real here; only the network,
// the signed session and the call access are faked. Unit tests on either side
// mock the other, so a refusal code the room client drops is only seen here.
const mocks = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('./room-consent-revision', () => ({
  publishMeetRoomConsentRevision: async () => {},
}));
vi.mock('../../call/lib/guest-access', () => ({
  getMeetGuestCallAccess: vi.fn(),
}));
vi.mock('../../call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string,
      public retryAfterSeconds?: number
    ) {
      super(message);
    }
  },
}));
vi.mock('../../call/lib/call-session', () => ({
  getMeetCallSession: async () => ({
    token: 'fixture-ticket',
    realtimeUrl: 'wss://realtime.example.invalid/realtime',
  }),
}));

import { MeetAiError, meetAiResponse } from './access';
import { recordMeetTranscriptSession } from './transcript-fence';

const host = '00000000-0000-4000-8000-0000000000aa';
const meetingId = '00000000-0000-4000-8000-0000000000bb';
const sessionId = '00000000-0000-4000-8000-0000000000dd';
const start = () =>
  recordMeetTranscriptSession({
    meetingId,
    actorId: host,
    sessionId,
    active: true,
  });
const roomAnswers = (status: number, body: object) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body, { status }))
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({
    user: { id: host },
    meeting: { id: meetingId, ws_id: meetingId },
    isHost: true,
    displayName: 'Host',
    admission: 'admitted',
    canReadWorkspace: true,
  });
});
afterEach(() => vi.unstubAllGlobals());

it('names a start the room refuses for missing transcript consent', async () => {
  roomAnswers(409, {
    error: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  const error = await start().catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(MeetAiError);
  expect(error).toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
  const response = await meetAiResponse(() => start());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    refusal: { code: 'consent_required' },
  });
});

it('keeps an unlisted room conflict a retryable outage', async () => {
  roomAnswers(409, { code: 'SOMETHING_INTERNAL' });
  await expect(start()).rejects.toMatchObject({ status: 503, code: undefined });
});

it('asks the host to join when the room says they are not in the call', async () => {
  roomAnswers(403, { error: 'Join an active meeting first' });
  await expect(start()).rejects.toMatchObject({ status: 409 });
});
