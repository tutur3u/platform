import { describe, expect, it } from 'vitest';
import {
  canMeetRealtimeLeadActivities,
  canMeetRealtimeManageParticipants,
  getMeetRealtimeScopesForRole,
  MEET_REALTIME_SCOPES,
  receivesMeetToolFrame,
} from './permissions';
import { MEET_CLASS_COHOST_SCOPE, withMeetRoomAdmin } from './room-admins';
import {
  ACTIVITY_SETTINGS,
  closeActivity,
  cohost,
  errorOf,
  forgedCohost,
  frame,
  host,
  leads,
  lobbyMember,
  member,
  nonLeads,
  questionId,
  room,
  settingsFrame,
  summon,
} from './room-activity-lead.fixtures';

const qaHostIn = (reply: readonly unknown[]) =>
  reply.some((entry) => (entry as { type?: string }).type === 'qa.host');

describe('the activity lead (host or room admin) leads the activities they run', () => {
  for (const [name, lead] of Object.entries(leads)) {
    it(`lets the ${name} summon people`, async () => {
      const result = await frame(await room(), lead, summon);
      expect(errorOf(result)).toBeUndefined();
      expect(result.direct).toEqual([
        {
          userId: member.userId,
          message: expect.objectContaining({
            type: 'navigation',
            mode: 'summon',
          }),
        },
      ]);
    });

    it(`lets the ${name} close an activity for everyone`, async () => {
      const result = await frame(await room(), lead, closeActivity);
      expect(errorOf(result)).toBeUndefined();
      expect(result.reply[0]).toMatchObject({
        type: 'navigation',
        mode: 'activity.close',
        requestId: 'close',
      });
      expect(result.direct.length).toBeGreaterThan(0);
    });

    for (const settings of ACTIVITY_SETTINGS)
      it(`lets the ${name} write ${Object.keys(settings)[0]}`, async () => {
        const result = await frame(await room(), lead, settingsFrame(settings));
        expect(errorOf(result)).toBeUndefined();
        expect(result.state.settings).toMatchObject(settings);
      });

    it(`lets the ${name} pin, moderate and clear Q&A and see the full view`, async () => {
      const state = await room();
      const pinned = await frame(state, lead, {
        type: 'qa.pin',
        questionId: questionId(state),
        pinned: true,
        requestId: 'pin',
      });
      expect(errorOf(pinned)).toBeUndefined();
      expect(qaHostIn(pinned.reply)).toBe(true);
      const hidden = await frame(pinned.state, lead, {
        type: 'qa.moderate',
        questionId: questionId(state),
        field: 'hidden',
        value: true,
        requestId: 'hide',
      });
      expect(errorOf(hidden)).toBeUndefined();
      const settings = await frame(hidden.state, lead, {
        type: 'qa.settings',
        answers: 'hosts',
        requestId: 'qa-settings',
      });
      expect(errorOf(settings)).toBeUndefined();
      const cleared = await frame(settings.state, lead, {
        type: 'qa.clear',
        requestId: 'clear',
      });
      expect(errorOf(cleared)).toBeUndefined();
      const acting = withMeetRoomAdmin(state, lead);
      expect(receivesMeetToolFrame(state, acting, { type: 'qa.host' })).toBe(
        true
      );
    });
  }

  it('sends the full Q&A view to every admitted lead, never to other people', async () => {
    const state = await room();
    const result = await frame(state, host, {
      type: 'qa.pin',
      questionId: questionId(state),
      pinned: true,
      requestId: 'pin',
    });
    const reached = result.direct
      .filter(({ message }) => message.type === 'qa.host')
      .map(({ userId }) => userId)
      .sort();
    expect(reached).toEqual(
      [leads.cohost.userId, leads.eventCohost.userId].sort()
    );
  });
});

describe('people who do not lead activities stay refused', () => {
  for (const [name, person] of Object.entries(nonLeads)) {
    it(`refuses Summon and closing an activity from the ${name}`, async () => {
      const state = await room();
      for (const message of [summon, closeActivity]) {
        const result = await frame(state, person, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.direct).toEqual([]);
      }
    });

    it(`refuses every activity setting from the ${name}`, async () => {
      const state = await room();
      for (const settings of ACTIVITY_SETTINGS) {
        const result = await frame(state, person, settingsFrame(settings));
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.settings).toEqual(state.settings);
      }
    });

    it(`refuses Q&A moderation and the full view to the ${name}`, async () => {
      const state = await room();
      for (const message of [
        { type: 'qa.pin', questionId: questionId(state), pinned: true },
        {
          type: 'qa.moderate',
          questionId: questionId(state),
          field: 'hidden',
          value: true,
        },
        { type: 'qa.settings', answers: 'hosts' },
        { type: 'qa.clear' },
      ]) {
        const result = await frame(state, person, message);
        expect(errorOf(result)).toBe('permission_denied');
      }
      expect(
        receivesMeetToolFrame(state, withMeetRoomAdmin(state, person), {
          type: 'qa.host',
        })
      ).toBe(false);
    });
  }

  it('lets anyone send a targetless follow stop for themselves', async () => {
    const result = await frame(await room(), nonLeads.member, {
      type: 'navigation.request',
      mode: 'follow.stop',
    });
    expect(errorOf(result)).toBeUndefined();
  });

  it('ignores a signed room-admin scope that is not on the room list outside event rooms', async () => {
    const state = await room();
    const acting = withMeetRoomAdmin(state, forgedCohost);
    expect(forgedCohost.scopes).toContain(MEET_CLASS_COHOST_SCOPE);
    expect(acting.scopes).not.toContain(MEET_CLASS_COHOST_SCOPE);
    expect(canMeetRealtimeLeadActivities(acting)).toBe(false);
    expect(errorOf(await frame(state, forgedCohost, summon))).toBe(
      'permission_denied'
    );
  });
});

describe('leading activities grants no participant management', () => {
  const managed = [
    {
      type: 'admission.decide',
      userId: lobbyMember.userId,
      admit: true,
      requestId: 'admit',
    },
    {
      type: 'participant.mute',
      userId: member.userId,
      kinds: ['audio'],
      requestId: 'mute',
    },
    { type: 'participant.remove', userId: member.userId, requestId: 'remove' },
    { type: 'admission.decideAll', admit: true, requestId: 'admit-all' },
  ];

  for (const [name, lead] of Object.entries({
    cohost: leads.cohost,
    eventCohost: leads.eventCohost,
  }))
    it(`still refuses the ${name} admitting, force-muting and removing`, async () => {
      const state = await room();
      expect(
        canMeetRealtimeManageParticipants(withMeetRoomAdmin(state, lead))
      ).toBe(false);
      for (const message of managed) {
        const result = await frame(state, lead, message);
        expect(errorOf(result)).toBe('permission_denied');
        expect(result.state.waiting[lobbyMember.userId]).toBeDefined();
        expect(result.state.presence[member.userId]).toBeDefined();
        expect(result.disconnect).toEqual([]);
      }
    });

  it('keeps join-QR settings with participant management and refuses a mixed patch from a co-host', async () => {
    const state = await room();
    for (const settings of [
      { joinQrHidden: true },
      { advancedTools: 'everyone', joinQrHidden: true },
      { defaultActivity: 'tool:polls', joinQrPinned: true },
    ]) {
      const refused = await frame(state, cohost, settingsFrame(settings));
      expect(errorOf(refused)).toBe('permission_denied');
      expect(refused.state.settings).toEqual(state.settings);
    }
    const mixed = await frame(
      state,
      host,
      settingsFrame({ advancedTools: 'everyone', joinQrHidden: true })
    );
    expect(errorOf(mixed)).toBeUndefined();
    expect(mixed.state.settings).toMatchObject({
      advancedTools: 'everyone',
      joinQrHidden: true,
    });
  });

  it('keeps media locks and other room settings off the co-host', async () => {
    const state = await room();
    for (const settings of [
      { micsLocked: true },
      { advancedTools: 'everyone', micsLocked: true },
      { advancedTools: 'everyone', transport: 'presence' },
      { transport: 'presence' },
    ]) {
      const result = await frame(state, cohost, settingsFrame(settings));
      expect(errorOf(result)).toBe('permission_denied');
    }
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

describe('revoking a co-host', () => {
  it('denies a revoked co-host on the very next frame (bound: 0 frames, same signed token, no refresh)', async () => {
    let state = await room();
    expect(errorOf(await frame(state, cohost, summon))).toBeUndefined();
    const revoked = await frame(state, host, {
      type: 'participant.roomAdmin',
      userId: cohost.userId,
      admin: false,
      requestId: 'revoke',
    });
    expect(errorOf(revoked)).toBeUndefined();
    state = revoked.state;
    // The same signed token, unchanged, on the next frame of each kind.
    expect(errorOf(await frame(state, cohost, summon))).toBe(
      'permission_denied'
    );
    expect(errorOf(await frame(state, cohost, closeActivity))).toBe(
      'permission_denied'
    );
    expect(
      errorOf(
        await frame(state, cohost, settingsFrame({ advancedTools: 'everyone' }))
      )
    ).toBe('permission_denied');
    expect(
      errorOf(
        await frame(state, cohost, {
          type: 'qa.pin',
          questionId: questionId(state),
          pinned: true,
        })
      )
    ).toBe('permission_denied');
    expect(
      receivesMeetToolFrame(state, withMeetRoomAdmin(state, cohost), {
        type: 'qa.host',
      })
    ).toBe(false);
  });
});
