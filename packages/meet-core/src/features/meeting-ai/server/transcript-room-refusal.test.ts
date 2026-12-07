import { afterEach, expect, it, vi } from 'vitest';

/**
 * The real room client between the transcript checks and the room's answer:
 * a consent refusal must reach the host as one, never as an unavailable room,
 * and a recorded but paused session must still refuse every chunk.
 */
const publish = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  WorkspaceStorageError: class extends Error {},
}));
vi.mock('../../call/lib/guest-access', () => ({
  getMeetGuestCallAccess: vi.fn(),
}));
vi.mock('../../call/lib/call-access', () => ({
  getMeetCallAccess: async () => ({
    user: { id: 'host' },
    meeting: { id: 'meeting', ws_id: 'workspace' },
    isHost: true,
  }),
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));
vi.mock('../../call/lib/call-session', () => ({
  getMeetCallSession: async () => ({
    realtimeUrl: 'wss://room.test/realtime',
    token: 'synthetic',
  }),
}));
vi.mock('./room-consent-revision', () => ({
  publishMeetRoomConsentRevision: publish,
}));
vi.mock('./access', () => ({
  MeetAiError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import {
  recordMeetTranscriptSession,
  requireMeetTranscriptFence,
} from './transcript-fence';

const room = (body: unknown, status = 200) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(body, { status }))
  );

afterEach(() => vi.unstubAllGlobals());

it('reports a refused session start as missing consent, not an unavailable room', async () => {
  room(
    {
      error: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
      code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
    },
    409
  );
  await expect(
    recordMeetTranscriptSession({
      meetingId: 'meeting',
      actorId: 'host',
      sessionId: 'session',
      active: true,
    })
  ).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
});

it('refuses a chunk of a recorded session while anyone has not allowed it', async () => {
  room({
    active: true,
    sessionActive: true,
    sourcesAllowed: false,
    captureRevision: 7,
    fence: { ready: false, pending: 1, declined: 0, admitted: 2 },
  });
  await expect(
    requireMeetTranscriptFence({
      meetingId: 'meeting',
      actorId: 'host',
      sessionId: 'session',
      captureRevision: 7,
      sourceAccountIds: ['host'],
    })
  ).rejects.toMatchObject({
    status: 409,
    code: 'MEET_TRANSCRIPT_CONSENT_REQUIRED',
  });
});
