import { describe, expect, it } from 'vitest';
import { admitOrHold, createMeetRoomSnapshot } from './index';
import { MIRA_ROOM_ALREADY_UPDATED } from './room-mira-acceptance';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import {
  applyMiraRoomConsent,
  MIRA_ROOM_NOTICE_VERSION,
} from './room-mira-consent';
import { acceptMira, miraToken } from './room-mira.fixtures';
import type { RoomServiceState } from './room-service';

const host = '00000000-0000-4000-8000-0000000000a1';
const coHost = '00000000-0000-4000-8000-0000000000a2';

const hostToken = () => miraToken(host, 'host');
const coHostToken = () =>
  miraToken(coHost, 'speaker', {
    scopes: ['meet:server', MEET_CLASS_COHOST_SCOPE],
  });

function room() {
  let state: RoomServiceState = createMeetRoomSnapshot();
  state = admitOrHold(state, hostToken(), '2026-12-03T00:00:00Z').state;
  state = admitOrHold(state, coHostToken(), '2026-12-03T00:00:00Z').state;
  return state;
}

const accept = (revision: number, expectedRevision?: number | null) => ({
  action: 'mira.room.accept',
  revision,
  capabilities: ['chat', 'captions', 'notes'],
  noticeVersion: MIRA_ROOM_NOTICE_VERSION,
  audienceAdultConfirmed: true,
  ...(expectedRevision !== undefined ? { expectedRevision } : {}),
});

const onLines = (state: RoomServiceState) =>
  (state.chat ?? []).filter((line) => line.notice?.kind === 'mira.on');

describe('two hosts turning on room Mira at once', () => {
  it('applies only the first acceptance; the second host is told it was already updated', () => {
    // Both hosts read the room while Mira was off, and the Meet Worker
    // allocated each of them a durable revision.
    const start = room();
    const first = applyMiraRoomConsent(start, coHostToken(), accept(2, null))!;
    expect(first.status).toBeUndefined();
    expect(first.state.miraRoom?.acceptance?.revision).toBe(2);

    const second = applyMiraRoomConsent(
      first.state,
      hostToken(),
      accept(3, null)
    )!;
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({ code: MIRA_ROOM_ALREADY_UPDATED });
    // The losing request leaves the room exactly as the winner left it.
    expect(second.state).toBe(first.state);
    expect(second.state.miraRoom?.acceptance?.acceptorAccountId).toBe(coHost);
    expect(onLines(second.state)).toHaveLength(1);
  });

  it('refuses either order the same way, whichever revision arrives first', () => {
    const start = room();
    const later = applyMiraRoomConsent(start, hostToken(), accept(3, null))!;
    const earlier = applyMiraRoomConsent(
      later.state,
      coHostToken(),
      accept(2, null)
    )!;
    expect(earlier.status).toBe(409);
    expect(earlier.body).toMatchObject({ code: MIRA_ROOM_ALREADY_UPDATED });
    expect(onLines(earlier.state)).toHaveLength(1);
  });

  it('applies a change made against the acceptance the host saw', () => {
    const on = acceptMira(room(), host);
    const current = on.miraRoom!.acceptance!.revision;
    const expanded = applyMiraRoomConsent(
      on,
      coHostToken(),
      accept(current + 1, current)
    )!;
    expect(expanded.status).toBeUndefined();
    expect(expanded.body).toMatchObject({ replacedRevision: current });
  });

  it('refuses a host who saw Mira on after another host turned it off', () => {
    const on = acceptMira(room(), host);
    const seen = on.miraRoom!.acceptance!.revision;
    const off = applyMiraRoomConsent(on, hostToken(), {
      action: 'mira.room.end',
      reason: 'turned_off',
    })!;
    const stale = applyMiraRoomConsent(
      off.state,
      coHostToken(),
      accept(seen + 1, seen)
    )!;
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: MIRA_ROOM_ALREADY_UPDATED });
    expect(stale.state.miraRoom?.acceptance ?? null).toBeNull();
  });

  it('keeps accepting a request without an expected revision', () => {
    const on = acceptMira(room(), host);
    const next = applyMiraRoomConsent(
      on,
      coHostToken(),
      accept(on.miraRoom!.lastRevision! + 1)
    )!;
    expect(next.status).toBeUndefined();
  });
});
