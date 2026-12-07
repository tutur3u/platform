import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  rpc: vi.fn(),
  fetch: vi.fn(),
  mode: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-session', () => ({
  getMeetCallSession: mocks.session,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock('@tuturuuu/utils/meet-event-rooms-server', () => ({
  readMeetEventRoomForCall: async () => null,
}));
vi.mock('./transcription-availability', () => ({
  readMeetTranscriptionAvailability: async () => ({ available: true }),
}));
vi.mock('../../../scenario/session', () => ({
  getScenarioSessionMode: mocks.mode,
}));

import { ScenarioSharingRefusedError } from '../../../scenario/sharing-policy';
import { readMeetingRoomPolicy } from './room-access';

const WS = '00000000-0000-4000-8000-0000000000a1';
const MEETING = '00000000-0000-4000-8000-0000000000b1';
const input = (isHost: boolean) => ({
  meetingId: MEETING,
  wsId: WS,
  userId: isHost ? 'host' : 'attendee',
  isHost,
  eventRoom: null,
});
const admins = new Set<string>();

beforeEach(() => {
  vi.resetAllMocks();
  admins.clear();
  mocks.mode.mockResolvedValue(null);
  mocks.session.mockResolvedValue({
    realtimeUrl: 'wss://rooms.example.test/ws',
    token: 'token',
  });
  // The room stored sharing and the preview as on before any scenario existed.
  mocks.fetch.mockImplementation(async () =>
    Response.json({
      ended: false,
      canReadNotes: true,
      settings: {
        shareNotes: true,
        shareNotesAfterMeeting: false,
        publicLinkPreview: true,
      },
    })
  );
  vi.stubGlobal('fetch', mocks.fetch);
  mocks.rpc.mockImplementation(async (_name, args) => ({
    data: admins.has(`${args.p_ws_id}:${args.p_user_id}`),
    error: null,
  }));
});

describe('room policy writes in a scenario session', () => {
  it.each([
    ['activity', { shareNotes: true }],
    ['activity', { publicLinkPreview: true }],
    ['dedicated', { shareNotes: true }],
    ['dedicated', { shareNotesAfterMeeting: true }],
    ['dedicated', { publicLinkPreview: true }],
  ] as const)(
    'refuses turning sharing on in %s mode before the room is written',
    async (mode, settings) => {
      mocks.mode.mockResolvedValue(mode);
      await expect(
        readMeetingRoomPolicy(input(true), settings)
      ).rejects.toBeInstanceOf(ScenarioSharingRefusedError);
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );

  it.each(['activity', 'dedicated'] as const)(
    'lets the host turn everything off in %s mode',
    async (mode) => {
      mocks.mode.mockResolvedValue(mode);
      const off = {
        shareNotes: false,
        shareNotesAfterMeeting: false,
        publicLinkPreview: false,
      };
      await readMeetingRoomPolicy(input(true), off);
      expect(mocks.fetch).toHaveBeenCalledOnce();
      const [, init] = mocks.fetch.mock.calls[0] as [URL, RequestInit];
      expect(init.method).toBe('PATCH');
      expect(JSON.parse(String(init.body))).toEqual(off);
    }
  );

  it('lets an ordinary meeting turn sharing on', async () => {
    await readMeetingRoomPolicy(input(true), { shareNotes: true });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('refuses turning sharing on without writing when the mode lookup fails', async () => {
    mocks.mode.mockRejectedValue(new Error('down'));
    await expect(
      readMeetingRoomPolicy(input(true), { shareNotes: true })
    ).rejects.toThrow('meet_room_policy_unavailable');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('still lets the host turn sharing off when the mode lookup fails', async () => {
    mocks.mode.mockRejectedValue(new Error('down'));
    await readMeetingRoomPolicy(input(true), { shareNotes: false });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('uses a mode the caller already read instead of looking it up', async () => {
    await expect(
      readMeetingRoomPolicy(
        { ...input(true), scenarioSessionMode: 'activity' },
        { publicLinkPreview: true }
      )
    ).rejects.toBeInstanceOf(ScenarioSharingRefusedError);
    expect(mocks.mode).not.toHaveBeenCalled();
  });
});

describe('room policy reads in a scenario session', () => {
  it('reports stored sharing and preview as off once an activity is locked', async () => {
    mocks.mode.mockResolvedValue('activity');
    const policy = await readMeetingRoomPolicy(input(true));
    expect(policy.settings).toMatchObject({
      shareNotes: false,
      shareNotesAfterMeeting: false,
      publicLinkPreview: false,
    });
    expect(policy.canReadNotes).toBe(true);
  });

  it('withdraws shared notes from attendees once an activity is locked', async () => {
    mocks.mode.mockResolvedValue('activity');
    expect((await readMeetingRoomPolicy(input(false))).canReadNotes).toBe(
      false
    );
  });

  it('keeps workspace admins reading notes in activity mode', async () => {
    mocks.mode.mockResolvedValue('activity');
    admins.add(`${WS}:attendee`);
    expect((await readMeetingRoomPolicy(input(false))).canReadNotes).toBe(true);
  });

  it('never lets anyone but the host read notes in a dedicated room', async () => {
    mocks.mode.mockResolvedValue('dedicated');
    admins.add(`${WS}:attendee`);
    expect((await readMeetingRoomPolicy(input(false))).canReadNotes).toBe(
      false
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect((await readMeetingRoomPolicy(input(true))).canReadNotes).toBe(true);
  });

  it('reads sharing and the preview as off when the mode lookup fails', async () => {
    mocks.mode.mockRejectedValue(new Error('down'));
    admins.add(`${WS}:attendee`);
    const host = await readMeetingRoomPolicy(input(true));
    expect(host.settings).toMatchObject({
      shareNotes: false,
      shareNotesAfterMeeting: false,
      publicLinkPreview: false,
    });
    expect((await readMeetingRoomPolicy(input(false))).canReadNotes).toBe(
      false
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('keeps an ordinary meeting policy as the room stored it', async () => {
    const policy = await readMeetingRoomPolicy(input(false));
    expect(policy.canReadNotes).toBe(true);
    expect(policy.settings?.publicLinkPreview).toBe(true);
  });
});
