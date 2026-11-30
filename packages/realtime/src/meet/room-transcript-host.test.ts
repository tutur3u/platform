import { MEET_CLASS_COHOST_SCOPE } from './class-timer';
import { describe, expect, it } from 'vitest';
import { createMeetRoomSnapshot } from './index';
import { createMeetRoomAccountAlias } from './room-account-alias';
import { admit, alice, bob, host, tokenOf } from './room-self-capture.fixtures';
import { applyTranscriptHostCommand } from './room-transcript-host';

describe('host transcript consent', () => {
  it('lists connected undecided people and limits nudges per account', () => {
    const state = [host, alice, bob].reduce(admit, createMeetRoomSnapshot());
    const connected = new Set([host, alice]);
    const alias = createMeetRoomAccountAlias(() => 'test-only');
    const hostToken = tokenOf(host);
    const participantId = alias(hostToken.roomId, alice);
    const pending = { action: 'transcript.host.pending' };
    const nudge = { action: 'transcript.host.nudge', participantId };

    expect(
      applyTranscriptHostCommand(
        state,
        tokenOf(alice),
        pending,
        connected,
        0,
        alias
      )?.status
    ).toBe(403);
    expect(
      applyTranscriptHostCommand(state, hostToken, pending, connected, 0, alias)
        ?.body
    ).toMatchObject({
      pending: [
        { participantId: alias(hostToken.roomId, host) },
        { participantId },
      ],
    });

    const admin = tokenOf(alice, {
      scopes: ['meet:server', MEET_CLASS_COHOST_SCOPE],
    });
    const nudgeHost = {
      action: 'transcript.host.nudge',
      participantId: alias(hostToken.roomId, host),
    };
    expect(
      applyTranscriptHostCommand(state, admin, nudgeHost, connected, 0, alias)
        ?.status
    ).toBe(403);
    const granted = { ...state, roomAdmins: [alice] };
    expect(
      applyTranscriptHostCommand(granted, admin, nudgeHost, connected, 0, alias)
        ?.directMessages
    ).toEqual([
      { userId: host, message: { type: 'transcript.consent.nudged' } },
    ]);

    const first = applyTranscriptHostCommand(
      state,
      hostToken,
      nudge,
      connected,
      0,
      alias
    );
    expect(first?.directMessages).toEqual([
      { userId: alice, message: { type: 'transcript.consent.nudged' } },
    ]);
    expect(
      applyTranscriptHostCommand(
        first!.state,
        hostToken,
        nudge,
        connected,
        59_999,
        alias
      )?.status
    ).toBe(429);
    expect(
      applyTranscriptHostCommand(
        first!.state,
        hostToken,
        nudge,
        connected,
        60_000,
        alias
      )?.body
    ).toEqual({ ok: true });
  });
});
