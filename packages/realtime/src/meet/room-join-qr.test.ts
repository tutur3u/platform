import { describe, expect, it } from 'vitest';
import {
  type MeetRealtimeClientMessage,
  meetRealtimeClientMessageSchema,
} from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
} from './room';
import {
  isMeetJoinQrPinned,
  isMeetJoinQrShown,
  meetJoinQrHidesAt,
} from './room-join-qr';
import { resolveRoomSettingsPatch } from './room-settings-gate';

const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const guestId = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const now = '2026-11-25T08:00:00.000Z';
const at = Date.parse(now);
const token = (role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: role === 'host' ? hostId : guestId,
    displayName: role,
    avatarUrl: 'https://example.com/avatar.png',
    roomId: 'test',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: {},
    scopes: getMeetRealtimeScopesForRole(role),
  });
const host = token('host');
const guest = token('speaker');
const cohost = { ...guest, scopes: [...guest.scopes, 'participants:manage'] };
const run = (
  state: ReturnType<typeof createMeetRoomSnapshot>,
  message: MeetRealtimeClientMessage,
  as = host,
  time = now
) =>
  applyMeetRoomCommand(state, {
    message,
    token: as,
    now: time,
    notesEligible: true,
  });
function admitted() {
  const hosting = admitOrHold(createMeetRoomSnapshot(), host, now).state;
  const waiting = admitOrHold(hosting, guest, now).state;
  return run(waiting, {
    type: 'admission.decide',
    userId: guestId,
    admit: true,
  }).state;
}

describe('stage join QR settings', () => {
  it('lets hosts and co-hosts hide and show the QR, not participants', () => {
    const state = admitted();
    const hide = {
      type: 'room.settings.update',
      settings: { joinQrHidden: true },
    } satisfies MeetRealtimeClientMessage;
    expect(
      run(state, hide, guest).state.settings?.joinQrHidden
    ).toBeUndefined();
    expect(run(state, hide, cohost).state.settings?.joinQrHidden).toBe(true);
    expect(run(state, hide, host).state.settings?.joinQrHidden).toBe(true);
  });

  it('stamps the room time when a manager changes the QR', () => {
    const state = admitted();
    const later = '2026-11-25T08:03:00.000Z';
    const set = run(
      state,
      { type: 'room.settings.update', settings: { joinQrAutoHide: 5 } },
      cohost,
      later
    ).state.settings;
    expect(set).toMatchObject({ joinQrAutoHide: 5, joinQrShownAt: later });
    const other = run(
      state,
      { type: 'room.settings.update', settings: { advancedTools: 'everyone' } },
      host,
      later
    ).state.settings;
    expect(other?.joinQrShownAt).toBeUndefined();
    const timed = run(state, {
      type: 'room.settings.update',
      settings: { joinQrAutoHide: 5 },
    }).state;
    const hidden = run(
      timed,
      { type: 'room.settings.update', settings: { joinQrHidden: true } },
      host,
      '2026-11-25T08:09:00.000Z'
    ).state.settings;
    // Hiding keeps the stamp; only showing or a new auto-hide restarts it.
    expect(hidden).toMatchObject({ joinQrHidden: true, joinQrShownAt: now });
  });

  it('announces the join QR feature and its clock with the settings', () => {
    const later = '2026-11-25T08:04:00.000Z';
    const result = run(
      admitted(),
      {
        type: 'room.settings.update',
        requestId: 'qr-1',
        settings: { joinQrHidden: false },
      },
      host,
      later
    );
    const expected = {
      type: 'room.settings',
      features: [
        'joinQr',
        'joinQrPin',
        'assistantLanguage',
        'reactionEmoji',
        'miraProactiveOptions',
        'chatHistory',
      ],
      serverNow: later,
    };
    expect(result.reply).toEqual([
      expect.objectContaining({ ...expected, requestId: 'qr-1' }),
    ]);
    expect(result.broadcast).toContainEqual(expect.objectContaining(expected));
  });

  it('takes Off or any whole minute up to four hours of auto-hide', () => {
    const parse = (joinQrAutoHide: unknown) =>
      meetRealtimeClientMessageSchema.safeParse({
        type: 'room.settings.update',
        settings: { joinQrAutoHide },
      }).success;
    expect([null, 1, 2, 5, 15, 240].map(parse)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect([0, 1.5, 241, '5'].map(parse)).toEqual([false, false, false, false]);
  });

  it('lets managers pin the QR to a placement and restarts its clock', () => {
    const state = admitted();
    const later = '2026-11-25T08:05:00.000Z';
    const pin = {
      type: 'room.settings.update',
      settings: {
        joinQrPinned: true,
        joinQrHidden: false,
        joinQrPlacement: 'center',
        joinQrAutoHide: 15,
      },
    } satisfies MeetRealtimeClientMessage;
    expect(
      run(state, pin, guest, later).state.settings?.joinQrPinned
    ).toBeUndefined();
    const pinned = run(state, pin, cohost, later);
    expect(pinned.state.settings).toMatchObject({
      joinQrPinned: true,
      joinQrPlacement: 'center',
      joinQrAutoHide: 15,
      joinQrShownAt: later,
    });
    // One settings message reaches the room; clients count down themselves.
    expect(
      pinned.broadcast?.filter(({ type }) => type === 'room.settings')
    ).toHaveLength(1);
    const unpinned = run(
      pinned.state,
      { type: 'room.settings.update', settings: { joinQrPinned: false } },
      host,
      '2026-11-25T08:06:00.000Z'
    ).state.settings;
    // Unpinning keeps the stamp and the placement for the next pin.
    expect(unpinned).toMatchObject({
      joinQrPinned: false,
      joinQrPlacement: 'center',
      joinQrShownAt: later,
    });
    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'room.settings.update',
        settings: { joinQrPlacement: 'middle' },
      }).success
    ).toBe(false);
  });

  it('stamps the HTTP settings write too', () => {
    const settings = resolveRoomSettingsPatch(
      { joinQrHidden: false },
      { shareNotes: false, joinQrHidden: true },
      host,
      {}
    );
    expect(settings).not.toBeInstanceOf(Response);
    expect(settings).toMatchObject({ joinQrHidden: false });
    expect(
      Date.parse((settings as { joinQrShownAt: string }).joinQrShownAt)
    ).not.toBeNaN();
  });
});

describe('isMeetJoinQrShown', () => {
  it('shows the QR by default and hides it when a manager does', () => {
    expect(isMeetJoinQrShown(undefined, at)).toBe(true);
    expect(isMeetJoinQrShown({}, at)).toBe(true);
    expect(isMeetJoinQrShown({ joinQrHidden: true }, at)).toBe(false);
  });

  it('hides the QR once the auto-hide minutes pass', () => {
    const settings = { joinQrAutoHide: 2, joinQrShownAt: now };
    expect(meetJoinQrHidesAt(settings)).toBe(at + 120_000);
    expect(isMeetJoinQrShown(settings, at + 119_999)).toBe(true);
    expect(isMeetJoinQrShown(settings, at + 120_000)).toBe(false);
    expect(
      isMeetJoinQrShown({ ...settings, joinQrAutoHide: null }, at + 600_000)
    ).toBe(true);
  });
});

describe('isMeetJoinQrPinned', () => {
  it('ends the pin when the QR hides or auto-hides', () => {
    const pinned = { joinQrPinned: true, joinQrShownAt: now };
    expect(isMeetJoinQrPinned(pinned, at)).toBe(true);
    expect(isMeetJoinQrPinned({ ...pinned, joinQrHidden: true }, at)).toBe(
      false
    );
    const timed = { ...pinned, joinQrAutoHide: 1 };
    expect(isMeetJoinQrPinned(timed, at + 59_999)).toBe(true);
    expect(isMeetJoinQrPinned(timed, at + 60_000)).toBe(false);
    expect(isMeetJoinQrPinned({}, at)).toBe(false);
  });
});
