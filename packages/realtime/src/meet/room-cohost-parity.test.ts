import { describe, expect, it } from 'vitest';
import {
  canMeetRealtimeManageParticipants,
  getMeetRealtimeScopesForRole,
  MEET_REALTIME_SCOPES,
} from './permissions';
import {
  cohost,
  errorOf,
  type Frame,
  frame,
  host,
  leads,
  lobbyMember,
  member,
  nonLeads,
  now,
  room,
  settingsFrame,
  token,
} from './room-activity-lead.fixtures';
import { createMeetPresence } from './room';
import { withMeetRoomAdmin } from './room-admins';

const coHosts = { cohost: leads.cohost, eventCohost: leads.eventCohost };

const admit: Frame = {
  type: 'admission.decide',
  userId: lobbyMember.userId,
  admit: true,
  requestId: 'admit',
};
const mute = (userId: string): Frame => ({
  type: 'participant.mute',
  userId,
  kinds: ['audio'],
  requestId: 'mute',
});
const remove = (userId: string): Frame => ({
  type: 'participant.remove',
  userId,
  requestId: 'remove',
});
const override = (userId: string): Frame => ({
  type: 'room.mediaOverride',
  userId,
  override: { mic: false },
  requestId: 'override',
});
const endRoom: Frame = { type: 'room.end', requestId: 'end' };
const appoint = (userId: string, admin = true): Frame => ({
  type: 'participant.roomAdmin',
  userId,
  admin,
  requestId: 'appoint',
});

describe('co-hosts manage the room like the host', () => {
  for (const [name, coHost] of Object.entries(coHosts)) {
    it(`lets the ${name} admit people from the lobby`, async () => {
      const state = await room();
      expect(
        canMeetRealtimeManageParticipants(withMeetRoomAdmin(state, coHost))
      ).toBe(true);
      const result = await frame(state, coHost, admit);
      expect(errorOf(result)).toBeUndefined();
      expect(result.state.waiting[lobbyMember.userId]).toBeUndefined();
    });

    it(`lets the ${name} admit everyone waiting`, async () => {
      const result = await frame(await room(), coHost, {
        type: 'admission.decideAll',
        admit: true,
        requestId: 'admit-all',
      });
      expect(errorOf(result)).toBeUndefined();
      expect(result.state.waiting[lobbyMember.userId]).toBeUndefined();
    });

    it(`lets the ${name} mute and remove a participant`, async () => {
      const state = await room();
      const muted = await frame(state, coHost, mute(member.userId));
      expect(errorOf(muted)).toBeUndefined();
      const removed = await frame(state, coHost, remove(member.userId));
      expect(errorOf(removed)).toBeUndefined();
      expect(removed.state.presence[member.userId]).toBeUndefined();
      expect(removed.disconnect).toContain(member.userId);
    });

    it(`lets the ${name} lock media and change join-QR and other settings`, async () => {
      const state = await room();
      for (const settings of [
        { micsLocked: true },
        { joinQrHidden: true },
        { advancedTools: 'everyone', joinQrPinned: true },
        { saveChat: true },
      ]) {
        const result = await frame(state, coHost, settingsFrame(settings));
        expect(errorOf(result)).toBeUndefined();
        expect(result.state.settings).toMatchObject(settings);
      }
      const overridden = await frame(state, coHost, override(member.userId));
      expect(errorOf(overridden)).toBeUndefined();
    });
  }
});

describe('the host stays above co-hosts', () => {
  for (const [name, coHost] of Object.entries(coHosts)) {
    it(`refuses the ${name} muting, removing or overriding the host`, async () => {
      const state = await room();
      for (const message of [
        mute(host.userId),
        remove(host.userId),
        override(host.userId),
      ]) {
        const result = await frame(state, coHost, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.presence[host.userId]).toBeDefined();
        expect(result.disconnect).toEqual([]);
      }
    });

    it(`refuses the ${name} ending the call for everyone`, async () => {
      const result = await frame(await room(), coHost, endRoom);
      expect(errorOf(result)).toBe('permission_denied');
      expect(result.state.ended).toBeFalsy();
      expect(result.broadcast).toEqual([]);
    });

    it(`refuses the ${name} appointing or removing co-hosts`, async () => {
      const state = await room();
      for (const message of [
        appoint(member.userId),
        appoint(cohost.userId, false),
      ]) {
        const result = await frame(state, coHost, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.roomAdmins).toEqual(state.roomAdmins);
      }
    });
  }

  it('lets the host end the call and appoint co-hosts', async () => {
    const state = await room();
    expect(errorOf(await frame(state, host, endRoom))).toBeUndefined();
    expect((await frame(state, host, endRoom)).state.ended).toBeTruthy();
    const appointed = await frame(state, host, appoint(member.userId));
    expect(errorOf(appointed)).toBeUndefined();
    expect(
      canMeetRealtimeManageParticipants(
        withMeetRoomAdmin(appointed.state, member)
      )
    ).toBe(true);
  });

  it('asks the host before a co-host summons them', async () => {
    const result = await frame(await room(), cohost, {
      type: 'navigation.request',
      mode: 'summon',
      targets: [host.userId, member.userId],
      view: { surface: 'stage' },
      requestId: 'summon',
    });
    expect(errorOf(result)).toBeUndefined();
    const sent = Object.fromEntries(
      result.direct.map(({ userId, message }) => [userId, message])
    );
    expect(sent[host.userId]).toMatchObject({ mode: 'summon', ask: true });
    expect(sent[member.userId]).not.toHaveProperty('ask');
  });

  it("asks every host device before a co-host's Summon or Follow, even with auto-accept on", async () => {
    let state = await room();
    // A co-host turns auto-accept on; the host is still asked.
    state = (
      await frame(state, cohost, settingsFrame({ navigationAutoAccept: true }))
    ).state;
    const hostPhone = token(12, 'host', { accountId: host.accountId });
    state = {
      ...state,
      presence: {
        ...state.presence,
        [hostPhone.userId]: createMeetPresence(hostPhone, now),
      },
    };
    for (const mode of ['summon', 'follow'] as const) {
      const result = await frame(state, cohost, {
        type: 'navigation.request',
        mode,
        targets: 'everyone',
        view: { surface: 'stage' },
        requestId: mode,
      });
      expect(errorOf(result)).toBeUndefined();
      const sent = Object.fromEntries(
        result.direct.map(({ userId, message }) => [userId, message])
      );
      expect(sent[host.userId]).toMatchObject({ mode, ask: true });
      expect(sent[hostPhone.userId]).toMatchObject({ mode, ask: true });
      expect(sent[member.userId]).not.toHaveProperty('ask');
    }
    // The host's own Summon moves people at once.
    const fromHost = await frame(state, host, {
      type: 'navigation.request',
      mode: 'summon',
      targets: [hostPhone.userId, member.userId],
      view: { surface: 'stage' },
      requestId: 'host-summon',
    });
    for (const { message } of fromHost.direct)
      expect(message).not.toHaveProperty('ask');
  });
});

describe('people who are not co-hosts still manage no one', () => {
  for (const [name, person] of Object.entries(nonLeads))
    it(`refuses the ${name} admitting, muting, removing and ending`, async () => {
      const state = await room();
      for (const message of [
        admit,
        mute(member.userId),
        remove(member.userId),
        endRoom,
        settingsFrame({ micsLocked: true }),
      ]) {
        const result = await frame(state, person, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.waiting[lobbyMember.userId]).toBeDefined();
        expect(result.disconnect).toEqual([]);
      }
    });

  it('drops participant management on the next frame after the host revokes the co-host', async () => {
    const revoked = await frame(
      await room(),
      host,
      appoint(cohost.userId, false)
    );
    expect(errorOf(revoked)).toBeUndefined();
    for (const message of [admit, mute(member.userId), remove(member.userId)])
      expect(errorOf(await frame(revoked.state, cohost, message))).toBe(
        'permission_denied'
      );
  });

  it('mints participants:manage for the host role only', () => {
    expect(getMeetRealtimeScopesForRole('host')).toContain(
      MEET_REALTIME_SCOPES.participantsManage
    );
    for (const role of ['speaker', 'viewer'] as const)
      expect(getMeetRealtimeScopesForRole(role)).not.toContain(
        MEET_REALTIME_SCOPES.participantsManage
      );
  });
});

/** Signed in, outside the workspace, with a token that claims the host role. */
const externalClaimingHost = token(11, 'host', { participantKind: 'guest' });

/** The room with `externalClaimingHost` seated as the room resolves them. */
async function roomWithExternal() {
  const state = await room();
  const seated = withMeetRoomAdmin(state, externalClaimingHost);
  return {
    ...state,
    presence: {
      ...state.presence,
      [seated.userId]: createMeetPresence(seated, now),
    },
  };
}

describe('a guest token that claims the host role is not the host', () => {
  const families: Array<[string, Frame]> = [
    ['admit', admit],
    ['mute', mute(member.userId)],
    ['remove', remove(member.userId)],
    ['room.end', endRoom],
    ['settings', settingsFrame({ micsLocked: true })],
    ['appoint', appoint(member.userId)],
    [
      'rename',
      { type: 'room.title.update', title: 'Taken over', requestId: 'title' },
    ],
    [
      'summon',
      {
        type: 'navigation.request',
        mode: 'summon',
        targets: [member.userId],
        view: { surface: 'stage' },
        requestId: 'summon',
      },
    ],
  ];
  for (const [name, person] of [
    ['anonymous guest', nonLeads.guestClaimingHost],
    ['attendee outside the workspace', externalClaimingHost],
  ] as const)
    for (const [family, message] of families)
      it(`refuses the ${name} on ${family}`, async () => {
        const state = await roomWithExternal();
        const result = await frame(state, person, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.ended).toBeFalsy();
        expect(result.state.roomAdmins).toEqual(state.roomAdmins);
        expect(result.state.waiting[lobbyMember.userId]).toBeDefined();
        expect(result.state.presence[member.userId]).toBeDefined();
        expect(result.disconnect).toEqual([]);
        expect(result.broadcast).toEqual([]);
        expect(result.direct).toEqual([]);
      });
});
