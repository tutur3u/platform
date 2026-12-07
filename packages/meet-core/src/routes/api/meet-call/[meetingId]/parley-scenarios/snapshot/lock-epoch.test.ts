import { beforeEach, describe, expect, it, vi } from 'vitest';

type Flags = {
  shareNotes: boolean;
  shareNotesAfterMeeting: boolean;
  publicLinkPreview: boolean;
};

const f = vi.hoisted(() => ({
  mode: null as 'activity' | 'dedicated' | null,
  stored: {} as Flags,
  /** The room refuses writes while the meeting is ordinary, or once locked. */
  refuseWrites: null as 'ordinary' | 'locked' | null,
  patches: 0,
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/realtime/meet', () => ({ MEET_LIVE_PARLEY_ENABLED: true }));
vi.mock('@tuturuuu/meet-core/runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: async () => true,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-session', () => ({
  getMeetCallSession: async () => ({
    realtimeUrl: 'wss://rooms.example.test/ws',
    token: 'token',
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({
    rpc: async () => ({ data: false, error: null }),
  }),
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: async () => null,
}));
vi.mock(
  '../../../../../../features/meeting-ai/server/transcription-availability',
  () => ({
    readMeetTranscriptionAvailability: async () => ({ available: true }),
  })
);
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  callRoomService: async () => ({ ok: true }),
  roomRoute: async (
    _request: Request,
    meetingId: string,
    work: (access: unknown) => Promise<unknown>
  ) => {
    try {
      const result = await work({
        user: { id: 'host' },
        meeting: { id: meetingId, ws_id: 'ws' },
        isHost: true,
        eventRoom: null,
      });
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      const problem = error as { status?: number; code?: string };
      return Response.json(
        { code: problem.code },
        { status: problem.status ?? 500 }
      );
    }
  },
}));
vi.mock('@tuturuuu/meet-core/scenario/session', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/meet-core/scenario/session')
  >()),
  getScenarioSessionMode: async () => f.mode,
  createActivityScenarioSnapshot: async () => {
    f.mode = 'activity';
    return {
      created: true,
      session: {
        meetingId: MEETING_ID,
        scenarioId: SCENARIO_ID,
        revision: 1,
        sessionMode: 'activity',
        createdBy: 'host',
        createdAt: '2026-12-07T00:00:00.000Z',
        snapshot: {
          title: 'Negotiation',
          category: 'Sales',
          briefing: 'Briefing',
          instructions: 'Instructions',
          roles: [],
          rubric: 'Rubric',
          enabled: true,
        },
      },
    };
  },
}));

import { readMeetingRoomPolicy } from '@tuturuuu/meet-core/features/meeting-ai/server/room-access';
import { POST } from './route';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const SCENARIO_ID = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const ON: Flags = {
  shareNotes: true,
  shareNotesAfterMeeting: true,
  publicLinkPreview: true,
};
const OFF: Flags = {
  shareNotes: false,
  shareNotesAfterMeeting: false,
  publicLinkPreview: false,
};

/** Stands in for the room Durable Object's `/room-state` storage. */
async function roomState(_url: URL, init: RequestInit) {
  if (init.method === 'PATCH') {
    f.patches += 1;
    if (f.refuseWrites === (f.mode === null ? 'ordinary' : 'locked'))
      return new Response(null, { status: 503 });
    f.stored = { ...f.stored, ...JSON.parse(String(init.body)) };
  }
  return Response.json({
    ended: false,
    canReadNotes: f.stored.shareNotes,
    settings: f.stored,
  });
}

const lock = () =>
  POST(
    new Request(
      `https://meet.test/api/meet-call/${MEETING_ID}/parley-scenarios/snapshot`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenarioId: SCENARIO_ID }),
      }
    ),
    { params: Promise.resolve({ meetingId: MEETING_ID }) }
  );
const read = (isHost: boolean) =>
  readMeetingRoomPolicy({
    meetingId: MEETING_ID,
    wsId: 'ws',
    userId: isHost ? 'host' : 'attendee',
    isHost,
    eventRoom: null,
  });

beforeEach(() => {
  f.mode = null;
  f.stored = { ...ON };
  f.refuseWrites = null;
  f.patches = 0;
  vi.stubGlobal('fetch', vi.fn(roomState));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('scenario lock epoch for notes sharing and the public preview', () => {
  it('keeps flags stored before the lock off after the session ends until the host turns them on', async () => {
    // The clear after the commit fails; the epoch written before it holds.
    f.refuseWrites = 'locked';
    expect((await lock()).status).toBe(201);
    expect(console.warn).toHaveBeenCalledOnce();
    f.refuseWrites = null;
    expect((await read(true)).settings).toEqual(OFF);
    expect((await read(false)).canReadNotes).toBe(false);
    await expect(
      readMeetingRoomPolicy(
        {
          meetingId: MEETING_ID,
          wsId: 'ws',
          userId: 'host',
          isHost: true,
          eventRoom: null,
        },
        { publicLinkPreview: true }
      )
    ).rejects.toMatchObject({ status: 403 });

    f.mode = null;
    expect((await read(true)).settings).toEqual(OFF);
    expect((await read(false)).canReadNotes).toBe(false);

    await readMeetingRoomPolicy(
      {
        meetingId: MEETING_ID,
        wsId: 'ws',
        userId: 'host',
        isHost: true,
        eventRoom: null,
      },
      { shareNotes: true, publicLinkPreview: true }
    );
    expect((await read(true)).settings).toMatchObject({
      shareNotes: true,
      publicLinkPreview: true,
    });
    expect((await read(false)).canReadNotes).toBe(true);
  });

  it('refuses the lock and leaves the meeting ordinary when the epoch write fails', async () => {
    f.refuseWrites = 'ordinary';
    const res = await lock();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'MEET_SCENARIO_UNAVAILABLE' });
    expect(f.mode).toBeNull();
    expect(f.patches).toBe(1);
  });
});
