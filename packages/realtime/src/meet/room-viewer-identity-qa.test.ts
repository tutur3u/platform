import { describe, expect, it, vi } from 'vitest';
import type { MeetRealtimeServerMessage } from './messages';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  createMeetPresence,
  createMeetRoomSnapshot,
  createMeetRoomSocketDelivery,
  type MeetRoomSocketAttachment,
} from './room';
import { MEET_CLASS_COHOST_SCOPE } from './room-admins';
import {
  createMeetRoomAccountAlias,
  meetRoomAccountAlias,
} from './room-account-alias';
import {
  isMeetViewerScopedFrame,
  meetFrameForViewer,
} from './room-viewer-identity';

const SECRET = 'test-realtime-secret';
const ROOM = 'ws:meeting';
const account = {
  host: '10000000-0000-4000-8000-000000000001',
  member: '10000000-0000-4000-8000-000000000002',
  outsideCohost: '10000000-0000-4000-8000-000000000003',
  otherOutside: '10000000-0000-4000-8000-000000000004',
};
const guestActor = 'guest-device-1';

function token(
  accountId: string,
  admission: 'open' | 'lobby',
  role: 'host' | 'speaker' = 'speaker'
) {
  return meetRealtimeTokenPayloadSchema.parse({
    accountId,
    userId: crypto.randomUUID(),
    role,
    admission,
    exp: 2_000_000_000,
    meetingId: '20000000-0000-4000-8000-000000000001',
    wsId: '30000000-0000-4000-8000-000000000001',
    roomId: ROOM,
    // Co-hosts carry the class co-host scope, which grants the full Q&A view.
    scopes: [...getMeetRealtimeScopesForRole(role), MEET_CLASS_COHOST_SCOPE],
  });
}

// A signed-in attendee from outside the workspace joins through the lobby;
// the host can still appoint them co-host, and co-hosts get the full Q&A view.
const outsideCohost = token(account.outsideCohost, 'lobby');
const memberCohost = token(account.member, 'open');

const hostView: MeetRealtimeServerMessage = {
  type: 'qa.host',
  snapshot: {
    questions: [
      {
        id: 'q1',
        participantId: 'p1',
        text: 'Who sees my vote?',
        upvotes: [account.host, account.member, guestActor],
        answered: false,
        hidden: false,
      },
      {
        id: 'q2',
        participantId: 'p2',
        text: 'Mine?',
        upvotes: [account.outsideCohost, account.member],
        answered: false,
        hidden: true,
        anonymous: true,
      },
    ],
    revision: 3,
  },
};
const alias = createMeetRoomAccountAlias(() => SECRET);
const realIds = (wire: string, except?: string) =>
  Object.values(account).filter((id) => id !== except && wire.includes(id));

describe('the full Q&A view for outside co-hosts', () => {
  it('is projected per viewer on every delivery path', () => {
    expect(isMeetViewerScopedFrame(hostView)).toBe(true);
  });

  it('keeps the frame unchanged for a workspace member co-host', () => {
    expect(meetFrameForViewer(hostView, memberCohost, alias)).toBe(hostView);
  });

  it('replaces other upvoters with room aliases and keeps exact counts', () => {
    const viewed = meetFrameForViewer(hostView, outsideCohost, alias);
    if (viewed.type !== 'qa.host') throw new Error('expected qa.host');
    expect(realIds(JSON.stringify(viewed), account.outsideCohost)).toEqual([]);
    const [q1, q2] = viewed.snapshot.questions;
    expect(q1!.upvotes).toEqual(
      [account.host, account.member, guestActor].map((id) =>
        meetRoomAccountAlias(SECRET, ROOM, id)
      )
    );
    expect(q1!.upvoteCount).toBe(3);
    // The viewer's own vote keeps its id, so the client still marks it as voted.
    expect(q2!.upvotes[0]).toBe(account.outsideCohost);
    expect(q2!.upvoteCount).toBe(2);
    expect(viewed.snapshot.revision).toBe(3);
  });

  it('omits other upvoters when no alias secret is configured, keeping counts', () => {
    const none = createMeetRoomAccountAlias(() => undefined);
    const viewed = meetFrameForViewer(hostView, outsideCohost, none);
    if (viewed.type !== 'qa.host') throw new Error('expected qa.host');
    expect(viewed.snapshot.questions.map((q) => q.upvotes)).toEqual([
      [],
      [account.outsideCohost],
    ]);
    expect(viewed.snapshot.questions.map((q) => q.upvoteCount)).toEqual([3, 2]);
  });
});

describe('a viewer with no account id', () => {
  it('gets every upvoter as a room alias, with exact counts', () => {
    const { accountId: _none, ...noAccount } = token(
      account.otherOutside,
      'lobby'
    );
    const viewed = meetFrameForViewer(hostView, noAccount, alias);
    if (viewed.type !== 'qa.host') throw new Error('expected qa.host');
    expect(realIds(JSON.stringify(viewed))).toEqual([]);
    expect(viewed.snapshot.questions[0]!.upvotes).toEqual(
      [account.host, account.member, guestActor].map((id) =>
        meetRoomAccountAlias(SECRET, ROOM, id)
      )
    );
    expect(viewed.snapshot.questions.map((q) => q.upvoteCount)).toEqual([3, 2]);
  });
});

/** Sockets for `people`, all admitted and on the room's co-host list. */
function moderatorRoom(people: ReturnType<typeof token>[]) {
  const sockets = people.map((t) => ({
    token: t,
    readyState: 1,
    send: vi.fn<(wire: string) => void>(),
    close: vi.fn(),
    deserializeAttachment: (): MeetRoomSocketAttachment => ({ token: t }),
    serializeAttachment: vi.fn<(value: MeetRoomSocketAttachment) => void>(),
  }));
  const now = '2026-11-28T08:00:00.000Z';
  const state = {
    ...createMeetRoomSnapshot(),
    roomAdmins: people.map((t) => t.accountId!),
    presence: Object.fromEntries(
      people.map((t) => [t.userId, createMeetPresence(t, now)])
    ),
  };
  const delivery = createMeetRoomSocketDelivery({
    sockets: () => sockets,
    read: () => state,
    fullPresence: () => ({ type: 'presence', roomId: ROOM, presence: [] }),
    announcements: () => [],
    accountAlias: alias,
  });
  const wire = (t: (typeof people)[number]) =>
    sockets
      .find((s) => s.token === t)!
      .send.mock.calls.map(([w]) => w!)
      .join('\n');
  return { sockets, delivery, wire };
}

const votedBy = (...upvotes: string[]): MeetRealtimeServerMessage => ({
  type: 'qa.host',
  snapshot: {
    questions: [
      {
        id: 'q',
        participantId: 'p',
        text: 'Who voted?',
        upvotes,
        answered: false,
        hidden: false,
      },
    ],
  },
});

describe('socket delivery of the full Q&A view', () => {
  it('projects the reply to the requesting socket', () => {
    const { sockets, delivery, wire } = moderatorRoom([outsideCohost]);
    delivery.sendToSocket(sockets[0]!, [
      votedBy(account.member, account.outsideCohost),
    ]);
    expect(realIds(wire(outsideCohost), account.outsideCohost)).toEqual([]);
    expect(wire(outsideCohost)).toContain(account.outsideCohost);
    expect(wire(outsideCohost)).toContain(
      meetRoomAccountAlias(SECRET, ROOM, account.member)
    );
  });

  it('aliases the one outside co-host a frame names for the other one', () => {
    const other = token(account.otherOutside, 'lobby');
    const people = [memberCohost, outsideCohost, other];
    const { delivery, wire } = moderatorRoom(people);
    const frame = votedBy(account.outsideCohost);
    for (const t of people) delivery.sendToUser(t.userId, [frame]);
    expect(wire(outsideCohost)).toContain(account.outsideCohost);
    expect(realIds(wire(other))).toEqual([]);
    expect(wire(other)).toContain(
      meetRoomAccountAlias(SECRET, ROOM, account.outsideCohost)
    );
    expect(wire(memberCohost)).toContain(account.outsideCohost);
  });

  it('never hands one outside co-host another one’s own account id', () => {
    const other = token(account.otherOutside, 'lobby');
    const people = [memberCohost, outsideCohost, other];
    const sockets = people.map((t) => ({
      token: t,
      readyState: 1,
      send: vi.fn<(wire: string) => void>(),
      close: vi.fn(),
      deserializeAttachment: (): MeetRoomSocketAttachment => ({ token: t }),
      serializeAttachment: vi.fn<(value: MeetRoomSocketAttachment) => void>(),
    }));
    const now = '2026-11-28T08:00:00.000Z';
    const state = {
      ...createMeetRoomSnapshot(),
      // The host appointed all three; the room's grant list is the authority.
      roomAdmins: people.map((t) => t.accountId!),
      presence: Object.fromEntries(
        people.map((t) => [t.userId, createMeetPresence(t, now)])
      ),
    };
    const delivery = createMeetRoomSocketDelivery({
      sockets: () => sockets,
      read: () => state,
      fullPresence: () => ({ type: 'presence', roomId: ROOM, presence: [] }),
      announcements: () => [],
      accountAlias: alias,
    });
    const frame: MeetRealtimeServerMessage = {
      type: 'qa.host',
      snapshot: {
        questions: [
          {
            id: 'q',
            participantId: 'p',
            text: 'Both outside co-hosts voted',
            upvotes: [account.outsideCohost, account.otherOutside],
            answered: false,
            hidden: false,
          },
        ],
      },
    };
    // One shared object, as the room sends to every moderator.
    for (const t of people) delivery.sendToUser(t.userId, [frame]);
    const wire = (t: typeof memberCohost) =>
      sockets
        .find((s) => s.token === t)!
        .send.mock.calls.map(([w]) => w!)
        .join('\n');
    expect(realIds(wire(outsideCohost), account.outsideCohost)).toEqual([]);
    expect(realIds(wire(other), account.otherOutside)).toEqual([]);
    expect(wire(outsideCohost)).toContain(account.outsideCohost);
    expect(wire(other)).toContain(account.otherOutside);
    expect(wire(memberCohost)).toContain(account.otherOutside);
  });

  it('aliases viewer-scoped frames for guest sockets carrying a forged host role claim', () => {
    const forgedAnonymous = meetRealtimeTokenPayloadSchema.parse({
      userId: crypto.randomUUID(),
      guest: true,
      role: 'host',
      admission: 'lobby',
      exp: 2_000_000_000,
      meetingId: '20000000-0000-4000-8000-000000000001',
      wsId: '30000000-0000-4000-8000-000000000001',
      roomId: ROOM,
      scopes: getMeetRealtimeScopesForRole('host'),
    });
    const forgedExternal = meetRealtimeTokenPayloadSchema.parse({
      ...token(account.outsideCohost, 'lobby', 'host'),
      participantKind: 'guest',
    });
    const { sockets, delivery, wire } = moderatorRoom([
      forgedAnonymous,
      forgedExternal,
    ]);
    const chatFrame: MeetRealtimeServerMessage = {
      type: 'chat.message',
      id: crypto.randomUUID(),
      body: 'hello',
      createdAt: '2026-11-28T08:00:00.000Z',
      displayName: 'Host',
      accountId: account.host,
      userId: crypto.randomUUID(),
    };
    delivery.sendToSocket(sockets[0]!, [chatFrame]);
    delivery.sendToSocket(sockets[1]!, [chatFrame]);
    for (const forged of [forgedAnonymous, forgedExternal]) {
      expect(realIds(wire(forged), forged.accountId)).toEqual([]);
      expect(wire(forged)).toContain(
        meetRoomAccountAlias(SECRET, ROOM, account.host)
      );
    }
  });
});

describe('the lobby and approved lists for outside co-hosts', () => {
  const avatar = (id: string) => `https://cdn.example/avatars/${id}.png`;
  const pending: MeetRealtimeServerMessage = {
    type: 'admission.pending',
    participants: [
      {
        userId: '40000000-0000-4000-8000-000000000001',
        accountId: account.otherOutside,
        displayName: 'Waiting person',
        avatarUrl: avatar(account.otherOutside),
        requestedAt: '2026-12-16T00:00:00.000Z',
      },
    ],
  };
  const approved: MeetRealtimeServerMessage = {
    type: 'admission.approved',
    participants: [
      {
        userId: account.member,
        displayName: 'Member',
        avatarUrl: avatar(account.member),
      },
      { userId: account.outsideCohost, displayName: 'Me' },
    ],
  };

  it('are projected per viewer', () => {
    expect(isMeetViewerScopedFrame(pending)).toBe(true);
    expect(isMeetViewerScopedFrame(approved)).toBe(true);
  });

  it('reach a member co-host unchanged', () => {
    expect(meetFrameForViewer(pending, memberCohost, alias)).toBe(pending);
    expect(meetFrameForViewer(approved, memberCohost, alias)).toBe(approved);
  });

  it('carry room aliases and no account avatars for an outside co-host', () => {
    for (const frame of [pending, approved]) {
      const wire = JSON.stringify(
        meetFrameForViewer(frame, outsideCohost, alias)
      );
      expect(realIds(wire, account.outsideCohost)).toEqual([]);
    }
    const viewed = meetFrameForViewer(approved, outsideCohost, alias);
    if (viewed.type !== 'admission.approved')
      throw new Error('expected admission.approved');
    expect(viewed.participants.map((p) => p.userId)).toEqual([
      meetRoomAccountAlias(SECRET, ROOM, account.member),
      account.outsideCohost,
    ]);
    const lobby = meetFrameForViewer(pending, outsideCohost, alias);
    if (lobby.type !== 'admission.pending')
      throw new Error('expected admission.pending');
    expect(lobby.participants[0]!.userId).toBe(
      '40000000-0000-4000-8000-000000000001'
    );
  });

  it('leave out approved entries without an alias', () => {
    const none = createMeetRoomAccountAlias(() => undefined);
    const viewed = meetFrameForViewer(approved, outsideCohost, none);
    if (viewed.type !== 'admission.approved')
      throw new Error('expected admission.approved');
    expect(viewed.participants.map((p) => p.userId)).toEqual([
      account.outsideCohost,
    ]);
  });
});
