import { beforeEach, describe, expect, it } from 'vitest';
import { MEET_ASSISTANT_USER_ID } from './assistant-mentions';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import {
  applyMiraRoomConsent,
  fenceMiraRoomRequest,
} from './room-mira-consent';
import { acceptMira, miraChoice, withConfirm } from './room-mira.fixtures';
import {
  type RoomChatMessage,
  roomService,
  type RoomServiceState,
} from './room-service';

const alice = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const meetingId = '00000000-0000-4000-8000-000000000002';
const mention = 'mention-1';
const token = (id: string) =>
  meetRealtimeTokenPayloadSchema.parse({
    exp: 2000000000,
    limits: {},
    meetingId,
    mode: 'call',
    role: 'speaker',
    roomId: 'room',
    scopes: ['meet:server'],
    userId: id,
    accountId: id,
    wsId: '00000000-0000-4000-8000-000000000003',
  });
/** The meet-realtime wrapper order: consent commands, then the fence. */
const service = (state: RoomServiceState, id: string, input: unknown) =>
  applyMiraRoomConsent(state, token(id), input) ??
  fenceMiraRoomRequest(state, token(id), input, () =>
    roomService(state, token(id), input)
  );
const choose = (state: RoomServiceState, id: string, choice: 'on' | 'off') =>
  withConfirm(service(state, id, miraChoice(state, choice)), (next, input) =>
    service(next, id, input)
  ).state;
const message = (id: string, accountId: string, body: string) =>
  ({
    type: 'chat.message',
    id,
    body,
    userId: accountId,
    accountId,
    displayName: accountId,
    createdAt: '2026-11-20T00:00:00Z',
  }) as RoomChatMessage;
const leave = (state: RoomServiceState, id: string) => ({
  ...state,
  presence: Object.fromEntries(
    Object.entries(state.presence).filter(
      ([, person]) => (person.accountId ?? person.userId) !== id
    )
  ),
});
const review = {
  text: 'Private answer from room context',
  continuation: JSON.stringify({ messages: [], context: { chat: [] } }),
  approvals: [{ id: 'approval', toolName: 'create_task', input: {} }],
  workspaceId: '00000000-0000-4000-8000-000000000003',
  workspaceName: 'Synthetic',
  timezone: 'UTC',
};
const LEASE = '00000000-0000-4000-8000-00000000ee01';
const dispatch = (leaseId = LEASE) => ({
  action: 'mira.room.dispatch',
  messageId: mention,
  leaseId,
});
const release = (leaseId = LEASE) => ({
  action: 'mira.room.release',
  messageId: mention,
  leaseId,
});
const blocked = { status: 409, body: { code: 'MIRA_ROOM_CONSENT_REQUIRED' } };

let reserved: RoomServiceState;
beforeEach(() => {
  let state = admitOrHold(
    createMeetRoomSnapshot(),
    token(alice),
    '2026-11-20T00:00:00Z'
  ).state;
  state = admitOrHold(state, token(bob), '2026-11-20T00:00:00Z').state;
  state = acceptMira(state, alice);
  state = choose(choose(state, alice, 'on'), bob, 'on');
  state = {
    ...state,
    chat: [
      message('bob-1', bob, 'Something only Bob said'),
      message(mention, alice, '@mira summarize this'),
    ],
  };
  const result = service(state, alice, {
    action: 'ai.reserve',
    messageId: mention,
  });
  expect(result.status ?? 200).toBe(200);
  reserved = result.state;
});

describe('room Mira source binding', () => {
  it('records every source account with its exact consent revision', () => {
    expect(reserved.aiRequests?.[mention]?.miraRoomSources).toEqual({
      [alice]: 1,
      [bob]: 1,
    });
    expect(service(reserved, alice, dispatch()).body).toEqual({
      ok: true,
      leaseId: LEASE,
      expiresInMs: 120_000,
    });
  });

  it('binds silent participants and counts only consented devices', () => {
    const undecided = '00000000-0000-4000-8000-0000000000c3';
    const secondDevice = '00000000-0000-4000-8000-0000000000e4';
    const state = admitOrHold(
      reserved,
      token(undecided),
      '2026-11-20T00:00:00Z'
    ).state;
    const snapshot = {
      ...state,
      presence: {
        ...state.presence,
        [secondDevice]: { ...state.presence[bob]!, userId: secondDevice },
      },
      aiRequests: undefined,
      chat: [message(mention, alice, '@mira summarize this')],
    };
    const result = service(snapshot, alice, {
      action: 'ai.reserve',
      messageId: mention,
    });
    expect(result.body).toMatchObject({
      meetingContext: {
        participantCount: 2,
        deviceCount: 3,
        participants: [
          { displayName: state.presence[alice]?.displayName },
          { displayName: state.presence[bob]?.displayName },
        ],
      },
    });
    expect(result.state.aiRequests?.[mention]?.miraRoomSources).toEqual({
      [alice]: 1,
      [bob]: 1,
    });
    const paused = choose(result.state, bob, 'off');
    expect(service(paused, alice, dispatch())).toMatchObject(blocked);
    expect(
      service(paused, alice, {
        action: 'ai.finish',
        messageId: mention,
        body: 'Late answer',
        costUsd: 0.001,
      })
    ).toMatchObject(blocked);
    const settled = service(paused, alice, {
      action: 'ai.finish',
      messageId: mention,
      costUsd: 0.001,
    });
    expect(settled).toMatchObject({ messages: [] });
    expect(settled.state.aiRequests?.[mention]).toMatchObject({
      status: 'failed',
      costUsd: 0.001,
    });
  });

  it('invalidates an interactive turn across invite and removal while allowing cost settlement', () => {
    const invited: RoomServiceState = {
      ...reserved,
      miraAttendee: {
        revision: 1,
        starts: [],
        attendee: {
          id: MEET_ASSISTANT_USER_ID,
          kind: 'ai_agent',
          displayName: 'Mira',
          muted: false,
        },
      },
    };
    const removed: RoomServiceState = {
      ...invited,
      miraAttendee: { revision: 2, starts: [], attendee: null },
    };
    for (const state of [invited, removed]) {
      expect(service(state, alice, dispatch())).toMatchObject(blocked);
      expect(
        service(state, alice, {
          action: 'ai.finish',
          messageId: mention,
          body: 'Late answer',
          costUsd: 0,
        })
      ).toMatchObject(blocked);
    }
    const settled = service(removed, alice, {
      action: 'ai.finish',
      messageId: mention,
      costUsd: 0.001,
    });
    expect(settled.state.aiRequests?.[mention]).toMatchObject({
      status: 'failed',
      costUsd: 0.001,
    });
    expect(settled).toMatchObject({ messages: [] });
  });

  it('never dispatches or publishes after a source author pauses and then leaves', () => {
    const state = leave(choose(reserved, bob, 'off'), bob);
    for (const input of [
      dispatch(),
      { action: 'ai.finish', messageId: mention, body: 'Answer', costUsd: 0 },
      {
        action: 'ai.review.save',
        messageId: mention,
        review,
        costUsd: 0,
      },
    ])
      expect(service(state, alice, input)).toMatchObject(blocked);
    // Cost-only settlement still finalizes the request without posting.
    const settled = service(state, alice, {
      action: 'ai.finish',
      messageId: mention,
      costUsd: 0.001,
    });
    expect(settled.status ?? 200).toBe(200);
    expect(settled.state.chat?.some((m) => m.assistant)).toBe(false);
  });

  it('treats a rejoin with a new Continue revision as stale for the old request', () => {
    let state = leave(choose(reserved, bob, 'off'), bob);
    state = admitOrHold(state, token(bob), '2026-11-20T00:01:00Z').state;
    state = choose(state, bob, 'on');
    expect(state.miraRoom?.choices[bob]?.revision).toBe(3);
    expect(service(state, alice, dispatch())).toMatchObject(blocked);
    expect(
      service(state, alice, {
        action: 'ai.finish',
        messageId: mention,
        body: 'Answer',
        costUsd: 0,
      })
    ).toMatchObject(blocked);
  });

  it('refuses to resume or share a saved review once its sources changed', () => {
    const saved = service(reserved, alice, {
      action: 'ai.review.save',
      messageId: mention,
      review,
      costUsd: 0,
    });
    expect(saved.status ?? 200).toBe(200);
    const revision = saved.state.aiRequests?.[mention]?.review?.revision;
    // Unchanged sources: resume reaches the base claim.
    expect(
      service(saved.state, alice, {
        action: 'ai.review.claim',
        messageId: mention,
        revision,
      }).status ?? 200
    ).toBe(200);
    const stale = leave(choose(saved.state, bob, 'off'), bob);
    for (const action of ['ai.review.claim', 'ai.review.share'])
      expect(
        service(stale, alice, { action, messageId: mention, revision })
      ).toMatchObject(blocked);
    // Discard always works so the requester can clear private content.
    const discarded = service(stale, alice, {
      action: 'ai.review.discard',
      messageId: mention,
      revision,
    });
    expect(discarded.status ?? 200).toBe(200);
  });

  it('treats a request reserved without recorded sources as stale', () => {
    const legacy = {
      ...reserved,
      aiRequests: {
        ...reserved.aiRequests,
        [mention]: {
          ...reserved.aiRequests![mention]!,
          miraRoomSources: undefined,
        },
      },
    };
    expect(service(legacy, alice, dispatch())).toMatchObject(blocked);
    expect(service(legacy, bob, dispatch())).toMatchObject(blocked);
  });

  it('never re-sends an earlier Mira reply that quotes an author who withdrew', () => {
    let state = leave(choose(reserved, bob, 'off'), bob);
    // Settle the first request (cost only) so a new mention can reserve.
    state = service(state, alice, {
      action: 'ai.finish',
      messageId: mention,
      costUsd: 0,
    }).state;
    state = {
      ...state,
      chat: [
        ...(state.chat ?? []),
        {
          ...message('mira-1', MEET_ASSISTANT_USER_ID, 'Bob said: secret'),
          assistant: true,
        },
        message('mention-2', alice, '@mira what did we decide?'),
      ],
    };
    const result = service(state, alice, {
      action: 'ai.reserve',
      messageId: 'mention-2',
    });
    expect(result.status ?? 200).toBe(200);
    const chat = (result.body as { chat: RoomChatMessage[] }).chat;
    expect(chat.map((m) => m.body)).not.toContain('Bob said: secret');
    expect(chat.map((m) => m.body)).not.toContain('Something only Bob said');
    expect(result.state.aiRequests?.['mention-2']?.miraRoomSources).toEqual({
      [alice]: 1,
    });
  });

  describe('dispatch admission leases', () => {
    const admitted = () => service(reserved, alice, dispatch()).state;

    it('reports an unchanged lease as current and clears it', () => {
      const state = admitted();
      expect(state.aiRequests?.[mention]?.miraDispatches).toHaveProperty(LEASE);
      const done = service(state, alice, release());
      expect(done.body).toEqual({ current: true });
      expect(done.state.aiRequests?.[mention]?.miraDispatches).toEqual({});
    });

    it('serializes a Pause after an admitted request and reports it stale on release', () => {
      // Admission happens first; the Pause lands while the request is in
      // flight and is ordered after it, so the response must be discarded.
      const paused = choose(admitted(), bob, 'off');
      expect(service(paused, alice, release()).body).toEqual({
        current: false,
      });
      expect(
        service(paused, alice, dispatch('00000000-0000-4000-8000-00000000ee02'))
      ).toMatchObject(blocked);
    });

    it('reports a Pause and new Continue during the lease as stale', () => {
      const flipped = choose(choose(admitted(), bob, 'off'), bob, 'on');
      expect(service(flipped, alice, release()).body).toEqual({
        current: false,
      });
    });

    it('refuses admission once consent is withdrawn before the request starts', () => {
      expect(
        service(choose(reserved, bob, 'off'), alice, dispatch())
      ).toMatchObject(blocked);
    });

    it('treats unknown or expired leases as stale and bounds active leases', () => {
      expect(service(reserved, alice, release()).body).toEqual({
        current: false,
      });
      const state = admitted();
      const expired = {
        ...state,
        aiRequests: {
          ...state.aiRequests,
          [mention]: {
            ...state.aiRequests![mention]!,
            miraDispatches: { [LEASE]: Date.now() - 121_000 },
          },
        },
      };
      expect(service(expired, alice, release()).body).toEqual({
        current: false,
      });
      let many = reserved;
      for (let index = 0; index < 8; index++)
        many = service(
          many,
          alice,
          dispatch(`00000000-0000-4000-8000-0000000001${index}0`)
        ).state;
      expect(
        service(many, alice, dispatch('00000000-0000-4000-8000-000000000999'))
      ).toMatchObject(blocked);
      // Only the requester can admit or release its request's dispatches.
      expect(service(reserved, bob, dispatch())).toMatchObject(blocked);
    });
  });
});

it('checks previews only for the requester while the room and lease are active', () => {
  const state = service(reserved, alice, dispatch()).state;
  const check = { ...dispatch(), action: 'mira.room.stream.check' };
  expect(service(state, alice, check).body).toEqual({ current: true });
  expect(service(state, bob, check)).toMatchObject(blocked);
  expect(service(choose(state, bob, 'off'), alice, check)).toMatchObject(
    blocked
  );
  expect(service({ ...state, ended: true }, alice, check).status).toBe(403);
});
