import { describe, expect, it } from 'vitest';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import { createMeetRoomSnapshot } from './room';
import { applyRoomTitle } from './room-title';

const base = {
  admission: 'open',
  userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
  roomId: 'ws:meeting',
  meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
  exp: 2_000_000_000,
  limits: {},
};
const service = (role: 'host' | 'speaker', extra: string[] = []) =>
  meetRealtimeTokenPayloadSchema.parse({
    ...base,
    role,
    scopes: [...getMeetRealtimeScopesForRole(role), 'meet:server', ...extra],
  });

describe('server title announcements', () => {
  const state = createMeetRoomSnapshot();
  const set = { action: 'room.title.set', title: ' Weekly sync ' };

  it('broadcasts the stored title for the host and co-hosts', () => {
    for (const token of [
      service('host'),
      service('speaker', ['class:cohost']),
    ]) {
      const result = applyRoomTitle(state, token, set);
      expect(result?.status).toBeUndefined();
      expect(result?.messages).toEqual([
        { type: 'room.title.changed', title: 'Weekly sync' },
      ]);
      expect(result?.state).toBe(state);
    }
  });

  it('refuses participants and browser tokens', () => {
    expect(applyRoomTitle(state, service('speaker'), set)?.status).toBe(403);
    const browser = meetRealtimeTokenPayloadSchema.parse({
      ...base,
      role: 'host',
      scopes: getMeetRealtimeScopesForRole('host'),
    });
    expect(applyRoomTitle(state, browser, set)?.status).toBe(403);
  });

  it('validates the title and ignores other commands', () => {
    for (const title of ['  ', 'x'.repeat(256), 42])
      expect(
        applyRoomTitle(state, service('host'), {
          action: 'room.title.set',
          title,
        })?.status
      ).toBe(400);
    expect(applyRoomTitle(state, service('host'), { action: 'x' })).toBeNull();
  });
});
