// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase } from '@/lib/calendar/test-fixtures/fake-supabase';

vi.mock('server-only', () => ({}));

const WS = '00000000-0000-4000-8000-0000000000a1';
const USER = '00000000-0000-4000-8000-0000000000b1';
const GUEST = '00000000-0000-4000-8000-0000000000c1';
const SHOWN = '00000000-0000-4000-8000-0000000000e2';
const HIDDEN = '00000000-0000-4000-8000-0000000000e3';
const MISSING = '00000000-0000-4000-8000-0000000000ff';

const mocks = vi.hoisted(() => ({
  db: null as any,
  provider: vi.fn(),
  resolveSource: vi.fn(),
  send: vi.fn(),
}));

vi.mock('next/server', async (load) => ({
  ...(await load<typeof import('next/server')>()),
  connection: async () => {},
}));
vi.mock('@/lib/calendar-event-permission', () => ({
  authorizeCalendarEventManagement: async () => ({
    sbAdmin: mocks.db.client,
    userId: USER,
    wsId: WS,
  }),
  isMeetingCalendarEvent: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock('@/lib/calendar/invitations/sender', () => ({
  sendInvitationEmail: mocks.send,
}));
vi.mock('@/lib/calendar/invitations/guest-visibility', async (load) => ({
  ...(await load<
    typeof import('@/lib/calendar/invitations/guest-visibility')
  >()),
  loadGuestEmailPolicy: async () => ({
    canViewPrivateInfo: true,
    hideMemberEmail: false,
  }),
}));
vi.mock('@/lib/calendar/meeting-provider-response', async (load) => ({
  ...(await load<typeof import('@/lib/calendar/meeting-provider-response')>()),
  respondToProviderMeeting: mocks.provider,
}));
vi.mock('@/lib/calendar/provider-writes', () => ({
  createGoogleAuthClient: mocks.provider,
  createProviderEvent: mocks.provider,
  deleteProviderEvent: mocks.provider,
  moveProviderEvent: mocks.provider,
  updateProviderEvent: mocks.provider,
}));
vi.mock('@/lib/calendar/source-resolver', () => ({
  isCalendarPreviewSourceEnabled: async () => false,
  resolveCalendarPreviewSource: async () => null,
  resolveCalendarSource: mocks.resolveSource,
  resolveCalendarSourceForEvent: mocks.resolveSource,
  resolveEarlierCopySource: mocks.resolveSource,
}));
vi.mock('@/lib/workspace-encryption', () => ({
  decryptEventFromStorage: async (event: unknown) => event,
  encryptEventForStorage: vi.fn(),
  getWorkspaceKey: async () => null,
  getWorkspaceKeyForWrite: async () => null,
}));

import { GET as ATTENDEES } from './[eventId]/attendees/route';
import {
  DELETE as REMOVE_GUEST,
  PATCH as CHANGE_GUEST,
} from './[eventId]/guests/[guestId]/route';
import { POST as NOTIFY } from './[eventId]/guests/notify/route';
import {
  GET as GUESTS,
  PATCH as GUEST_SETTINGS,
  POST as ADD_GUESTS,
} from './[eventId]/guests/route';
import { GET as PREVIEW } from './[eventId]/link-preview/route';
import {
  DELETE as UNLINK_MEET,
  POST as LINK_MEET,
} from './[eventId]/meet/route';
import { POST as RESPOND } from './[eventId]/response/route';
import { DELETE, PUT } from './[eventId]/route';

type Route = (
  request: Request,
  context: {
    params: Promise<{ wsId: string; eventId: string; guestId: string }>;
  }
) => Promise<Response>;

const guests = [{ source: 'email', email: 'guest@example.invalid' }];
const routes: [name: string, run: Route, method: string, body?: unknown][] = [
  ['the guests', GUESTS, 'GET'],
  ['adding guests', ADD_GUESTS, 'POST', { guests }],
  ['guest settings', GUEST_SETTINGS, 'PATCH', { guestsCanModify: true }],
  ['changing a guest', CHANGE_GUEST, 'PATCH', { optional: true }],
  ['removing a guest', REMOVE_GUEST, 'DELETE'],
  ['notifying guests', NOTIFY, 'POST', { kind: 'update' }],
  ['the attendees', ATTENDEES, 'GET'],
  ['a response', RESPOND, 'POST', { response: 'accepted' }],
  ['linking a room', LINK_MEET, 'POST', {}],
  ['unlinking a room', UNLINK_MEET, 'DELETE'],
  ['the link preview', PREVIEW, 'GET'],
  ['an edit', PUT, 'PUT', { locked: true }],
  ['a delete', DELETE, 'DELETE'],
];

const event = (id: string, calendarId: string) => ({
  id,
  title: id,
  ws_id: WS,
  start_at: '2026-12-20T09:00:00.000Z',
  end_at: '2026-12-20T10:00:00.000Z',
  provider: 'google',
  source_calendar_id: 'workspace-calendar',
  external_calendar_id: calendarId,
  external_event_id: `provider-${id}`,
  google_calendar_id: calendarId,
  scheduling_metadata: null,
});

/** `state` is what the operation functions say about the stored events. */
function seed(state: 'none' | 'read-only' | 'pending' = 'none') {
  mocks.db = fakeSupabase(
    {
      workspaces: [{ id: WS, personal: false }],
      calendar_connections: [
        { ws_id: WS, provider: 'google', calendar_id: 'on', is_enabled: true },
        {
          ws_id: WS,
          provider: 'google',
          calendar_id: 'off',
          is_enabled: false,
        },
      ],
      calendar_event_guests: [
        { id: GUEST, event_id: HIDDEN, last_invited_sequence: 0 },
      ],
      calendar_event_invitation_settings: [
        { event_id: HIDDEN, ical_sequence: 0 },
      ],
      workspace_calendar_events: [event(SHOWN, 'on'), event(HIDDEN, 'off')],
    },
    {
      rpc: (name, { p_event_id }) => {
        const stored = p_event_id === SHOWN || p_event_id === HIDDEN;
        if (name === 'calendar_provider_series_is_readonly')
          return stored && state === 'read-only';
        if (name !== 'calendar_retained_generation' || !stored) return null;
        return state === 'pending'
          ? {
              generation: '1',
              intentKind: 'update',
              operationId: null,
              pending: true,
              phase: 'dispatched',
            }
          : null;
      },
    }
  );
}

async function answer(
  [, run, method, body]: (typeof routes)[number],
  eventId: string
) {
  const response = await run(
    new Request(`https://calendar.test/events/${eventId}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ wsId: WS, eventId, guestId: GUEST }) }
  );
  return { status: response.status, body: await response.text() };
}

describe('the routes for one event', () => {
  beforeEach(() => vi.clearAllMocks());

  describe.each(['none', 'read-only', 'pending'] as const)(
    'with operation state %s',
    (state) => {
      beforeEach(() => seed(state));

      it.each(routes)(
        'answer %s of an event that is not shown like a missing one',
        async (...route) => {
          const hidden = await answer(route, HIDDEN);

          expect(hidden.status).toBe(404);
          expect(hidden).toEqual(await answer(route, MISSING));
          expect(
            mocks.db.queries.filter(
              ({ action }: { action: string }) => action !== 'select'
            )
          ).toEqual([]);
          expect(mocks.provider).not.toHaveBeenCalled();
          expect(mocks.resolveSource).not.toHaveBeenCalled();
          expect(mocks.send).not.toHaveBeenCalled();
        }
      );
    }
  );

  it('still find an event that is shown', async () => {
    seed();
    const named = (name: string) => routes.find(([route]) => route === name)!;

    const list = await answer(named('the guests'), SHOWN);
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body)).toMatchObject({ native: false, guests: [] });
    for (const name of ['adding guests', 'linking a room'])
      expect((await answer(named(name), SHOWN)).status).toBe(409);
    seed('read-only');
    for (const name of ['an edit', 'a delete'])
      expect((await answer(named(name), SHOWN)).status).toBe(422);
    seed('pending');
    for (const name of ['an edit', 'a delete', 'a response', 'the attendees'])
      expect((await answer(named(name), SHOWN)).status).toBe(409);
  });
});
