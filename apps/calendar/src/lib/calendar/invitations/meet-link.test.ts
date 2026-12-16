import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { decodeRoomCode } from '@tuturuuu/utils/meet-room-code';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./context', async (load) => ({
  ...(await load<typeof import('./context')>()),
  loadInvitationEvent: vi.fn(async () => STORED),
  assertNativeInvitationEvent: () => {},
  ensureInvitationSettings: vi.fn(async () => ({ meet_meeting_id: null })),
}));

import type { CalendarEventRow } from './context';
import { linkEventMeeting, loadEventLinks, meetingUrlFor } from './meet-link';

const WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';
const MEETING = '5e5217de-1f38-4a1e-9b6d-3c2f8a7e1d40';
const STORED = {
  id: EVENT,
  ws_id: WS,
  title: 'Sync',
  start_at: '2026-12-08T02:00:00.000Z',
  is_encrypted: false,
  task_id: null,
  scheduling_metadata: null,
} as unknown as CalendarEventRow;

/** The legacy detail URL shape (`/<ws>/meetings/<id>`) must never appear. */
const LEGACY = /\/meetings\//u;

function expectRoomUrl(url: string | undefined) {
  expect(url).toBeDefined();
  const parsed = new URL(url ?? '');
  const code = /\/r\/([0-9a-z-]+)$/u.exec(parsed.pathname)?.[1];
  expect(code).toBeDefined();
  expect(decodeRoomCode(code ?? '')).toBe(MEETING);
  expect(url).not.toMatch(LEGACY);
  expect(url).not.toContain(WS);
}

function admin() {
  const writes: Array<{ table: string; values: unknown }> = [];
  const chain = (table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: { id: MEETING }, error: null }),
      insert: () => query,
      update: (values: unknown) => {
        writes.push({ table, values });
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    };
    return query;
  };
  const client = {
    from: chain,
    schema: () => ({
      from: (table: string) => ({
        update: (values: unknown) => {
          writes.push({ table, values });
          return { eq: async () => ({ error: null }) };
        },
      }),
    }),
  } as unknown as TypedSupabaseClient;
  return { client, writes };
}

describe('one Meet link per meeting event', () => {
  it('builds the room URL from the meeting id alone', () => {
    expectRoomUrl(meetingUrlFor(MEETING));
  });

  it('shows the room URL as the join link of a scheduled meeting', async () => {
    const links = await loadEventLinks(admin().client, {
      wsId: WS,
      event: {
        ...STORED,
        scheduling_metadata: { type: 'tuturuuu_meeting', meeting_id: MEETING },
      } as CalendarEventRow,
      meetMeetingId: null,
    });
    expectRoomUrl(links.meeting?.url);
  });

  it('shows no join link for a malformed meeting id', async () => {
    const links = await loadEventLinks(admin().client, {
      wsId: WS,
      event: {
        ...STORED,
        scheduling_metadata: { type: 'tuturuuu_meeting', meeting_id: 'x' },
      } as CalendarEventRow,
      meetMeetingId: null,
    });
    expect(links.meeting).toBeNull();
  });

  it('stores the room URL when Calendar turns on Meet for an event', async () => {
    const { client, writes } = admin();
    const result = await linkEventMeeting(client, {
      wsId: WS,
      eventId: EVENT,
      actorUserId: '00000000-0000-4000-8000-0000000000cc',
      decrypt: async (event) => event,
      canHostMeeting: async () => true,
    });
    expectRoomUrl(result.url);
    const settings = writes.find(
      (write) => write.table === 'calendar_event_invitation_settings'
    )?.values as { conference_url: string };
    const event = writes.find(
      (write) => write.table === 'workspace_calendar_events'
    )?.values as { scheduling_metadata: { meeting_url: string } };
    expectRoomUrl(settings.conference_url);
    expectRoomUrl(event.scheduling_metadata.meeting_url);
    expect(JSON.stringify(writes)).not.toMatch(LEGACY);
  });
});
