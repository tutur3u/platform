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
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import { canAcceptMiraRoom } from './room-mira-acceptance';
import { roomService } from './room-service';

const hostId = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const guestId = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const now = '2026-12-02T09:00:00.000Z';
const token = (role: 'host' | 'speaker') =>
  meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: role === 'host' ? hostId : guestId,
    displayName: role,
    roomId: 'test',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: {},
    scopes: getMeetRealtimeScopesForRole(role),
  });
const host = token('host');
const guest = token('speaker');
// An event-room co-host or a host-assigned room admin: Mira's own authority.
const cohost = { ...guest, scopes: [...guest.scopes, MEET_CLASS_COHOST_SCOPE] };
const manager = {
  ...guest,
  scopes: [...guest.scopes, 'participants:manage'],
};
const run = (
  state: ReturnType<typeof createMeetRoomSnapshot>,
  message: MeetRealtimeClientMessage,
  as = host
) => applyMeetRoomCommand(state, { message, token: as, now });
const setLanguage = (assistantLanguage: string) =>
  meetRealtimeClientMessageSchema.parse({
    type: 'room.settings.update',
    settings: { assistantLanguage },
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

describe('Mira meeting language room setting', () => {
  it('lets hosts and room co-hosts set it and announces it to everyone', () => {
    const byHost = run(admitted(), setLanguage('vi-VN'));
    expect(byHost.state.settings?.assistantLanguage).toBe('vi-VN');
    expect(byHost.broadcast).toContainEqual(
      expect.objectContaining({
        type: 'room.settings',
        settings: expect.objectContaining({ assistantLanguage: 'vi-VN' }),
        features: expect.arrayContaining(['assistantLanguage']),
      })
    );
    expect(
      run(admitted(), setLanguage('ja-JP'), cohost).state.settings
        ?.assistantLanguage
    ).toBe('ja-JP');
  });

  it('matches who can invite or control Mira', () => {
    const state = admitted();
    for (const actor of [host, cohost, manager, guest]) {
      const result = run(state, setLanguage('ko-KR'), actor);
      expect(result.state.settings?.assistantLanguage === 'ko-KR').toBe(
        canAcceptMiraRoom(state, actor)
      );
    }
    expect(canAcceptMiraRoom(state, cohost)).toBe(true);
    expect(canAcceptMiraRoom(state, manager)).toBe(false);
  });

  it('refuses room admins once the meeting has ended or they left', () => {
    const ended = run(admitted(), setLanguage('vi-VN'), cohost).state;
    const afterEnd = run(
      { ...ended, ended: true },
      setLanguage('th-TH'),
      cohost
    );
    expect(afterEnd.state.settings?.assistantLanguage).toBe('vi-VN');
    expect(afterEnd.reply[0]).toMatchObject({ type: 'room.ended' });
    const absent = run(
      admitOrHold(createMeetRoomSnapshot(), host, now).state,
      setLanguage('th-TH'),
      cohost
    );
    expect(absent.state.settings?.assistantLanguage).toBeUndefined();
    expect(absent.reply[0]).toMatchObject({ error: 'permission_denied' });
  });

  it('refuses participants who do not manage the room', () => {
    const result = run(admitted(), setLanguage('vi-VN'), guest);
    expect(result.state.settings?.assistantLanguage).toBeUndefined();
    expect(result.reply[0]).toMatchObject({ error: 'permission_denied' });
  });

  it('rejects languages outside the catalog before they reach the room', () => {
    expect(
      meetRealtimeClientMessageSchema.safeParse({
        type: 'room.settings.update',
        settings: { assistantLanguage: 'vi' },
      }).success
    ).toBe(false);
  });

  it('gives Private Mira only the meeting language, not room content', () => {
    const state = run(admitted(), setLanguage('vi-VN')).state;
    const read = roomService(
      state,
      { ...guest, scopes: ['meet:server'] },
      { action: 'mira.private.read' }
    );
    expect(read.body).toMatchObject({ language: 'vi-VN', admitted: true });
    expect(read.body).not.toHaveProperty('chat');
    expect(read.body).not.toHaveProperty('participants');
  });
});
