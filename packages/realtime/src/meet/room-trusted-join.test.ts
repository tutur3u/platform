import { describe, expect, it } from 'vitest';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  type MeetRoomSnapshot,
} from './room';
import { isMeetExternalParticipant } from './room-display-name';
import { seesMeetAccountIds } from './room-viewer-identity';

const now = '2026-12-06T09:00:00.000Z';
const id = (n: number) =>
  `7d2c4b1e-3a5f-4c6d-8e9f-${String(n).padStart(12, '0')}`;
const token = (n: number, overrides: Record<string, unknown> = {}) => {
  const role = n === 1 ? 'host' : 'speaker';
  return meetRealtimeTokenPayloadSchema.parse({
    role,
    admission: role === 'host' ? 'open' : 'lobby',
    userId: id(n),
    accountId: id(n),
    displayName: `person ${n}`,
    roomId: 'workspace:meeting',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: { maxRoomDurationSeconds: 2 * 60 * 60 },
    scopes: getMeetRealtimeScopesForRole(role),
    ...overrides,
  });
};
const host = token(1);
const trusted = token(2, { trustedJoin: true });
const outsider = token(3);
const hosted = () => admitOrHold(createMeetRoomSnapshot(), host, now).state;

describe('a trusted join', () => {
  it('is seated without the lobby while an ordinary outsider waits', () => {
    let state = hosted();
    state = admitOrHold(state, trusted, now).state;
    state = admitOrHold(state, outsider, now).state;
    expect(state.presence[trusted.userId]).toBeDefined();
    expect(state.waiting[trusted.userId]).toBeUndefined();
    expect(state.presence[outsider.userId]).toBeUndefined();
    expect(state.waiting[outsider.userId]).toBeDefined();
  });

  it('keeps an outside viewer’s identity limits', () => {
    expect(trusted.admission).toBe('lobby');
    expect(seesMeetAccountIds(trusted)).toBe(false);
    expect(isMeetExternalParticipant(trusted)).toBe(true);
  });

  it('waits when the host closed admission', () => {
    const base = hosted();
    const closed: MeetRoomSnapshot = {
      ...base,
      settings: { ...base.settings, admissionClosed: true },
    } as MeetRoomSnapshot;
    const joined = admitOrHold(closed, trusted, now).state;
    expect(joined.presence[trusted.userId]).toBeUndefined();
    expect(joined.waiting[trusted.userId]).toBeDefined();
  });

  it('waits after the host removed or denied the account', () => {
    const denied: MeetRoomSnapshot = {
      ...hosted(),
      deniedAutoAdmission: [trusted.accountId as string],
      deniedAt: { [trusted.accountId as string]: Date.parse(now) - 1000 },
    };
    const joined = admitOrHold(denied, trusted, now).state;
    expect(joined.presence[trusted.userId]).toBeUndefined();
    expect(joined.waiting[trusted.userId]).toBeDefined();
  });

  it('is never issued to anonymous guests', () => {
    const guest = token(4, { guest: true, trustedJoin: true });
    const joined = admitOrHold(hosted(), guest, now).state;
    expect(joined.presence[guest.userId]).toBeUndefined();
  });
});
