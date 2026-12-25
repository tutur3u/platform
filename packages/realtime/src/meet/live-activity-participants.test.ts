import { describe, expect, it } from 'vitest';
import {
  action,
  cohost,
  error,
  guest,
  host,
  now,
  other,
  read,
  room,
} from './live-activities.fixtures';
import type { LiveActivitiesHost } from './live-activities-schema';
import { createMeetPresence, type MeetRoomSnapshot } from './room';

const account = crypto.randomUUID();
const device = () => ({
  ...guest,
  userId: crypto.randomUUID(),
  accountId: account,
});
type Token = typeof host;
const laptop = device();
const phone = device();
const enter = (state: MeetRoomSnapshot, token: Token): MeetRoomSnapshot => ({
  ...state,
  presence: {
    ...state.presence,
    [token.userId]: createMeetPresence(token, now),
  },
});
const leave = (state: MeetRoomSnapshot, token: Token): MeetRoomSnapshot => {
  const { [token.userId]: _left, ...presence } = state.presence;
  return { ...state, presence };
};
const mine = (state: MeetRoomSnapshot, token: Token) => {
  const reply = read(state, token).reply.find(
    (message) => message.type === 'activity.mine'
  );
  if (reply?.type !== 'activity.mine') throw new Error('No own view');
  return reply.mine;
};
const hosted = (state: MeetRoomSnapshot): LiveActivitiesHost => {
  const reply = read(state, host).reply.find(
    (message) => message.type === 'activity.host'
  );
  if (reply?.type !== 'activity.host') throw new Error('No manager view');
  return reply.host;
};
const shared = (state: MeetRoomSnapshot) => {
  const reply = read(state, other).reply[0];
  if (reply?.type !== 'activity.snapshot') throw new Error('No room view');
  return reply.snapshot;
};

function quiz() {
  let { state } = action(enter(room(), laptop), host, {
    kind: 'game.set',
    rounds: [1, 2].map((round) => ({
      prompt: `Round ${round}`,
      options: ['A', 'B'],
      answer: 0,
      seconds: 60,
    })),
  });
  state = action(state, host, { kind: 'game.start' }).state;
  return state;
}
const answer = (state: MeetRoomSnapshot, token: Token, choice = 0) =>
  action(state, token, {
    kind: 'game.answer',
    roundId: shared(state).game.round!.id,
    choice,
  });
const step = (state: MeetRoomSnapshot, kind: 'game.reveal' | 'game.next') =>
  action(state, host, { kind, roundId: shared(state).game.round!.id }).state;

function assessment() {
  let { state } = action(enter(room(), laptop), host, {
    kind: 'assessment.set',
    items: [{ prompt: 'Why?', kind: 'short' }],
  });
  state = action(state, host, {
    kind: 'assessment.status',
    status: 'open',
    from: 'draft',
    attemptId: shared(state).assessment.attemptId,
  }).state;
  return { state, itemId: shared(state).assessment.items[0]!.id };
}
const submit = (
  state: MeetRoomSnapshot,
  token: Token,
  itemId: string,
  text: string
) => action(state, token, { kind: 'assessment.submit', itemId, answer: text });
const close = (state: MeetRoomSnapshot) =>
  action(state, host, {
    kind: 'assessment.status',
    status: 'closed',
    from: 'open',
    attemptId: shared(state).assessment.attemptId,
  }).state;
const grade = (
  state: MeetRoomSnapshot,
  participantId: string,
  itemId: string
) =>
  action(state, host, {
    kind: 'assessment.grade',
    attemptId: shared(state).assessment.attemptId,
    itemId,
    participantId,
    revision: 0,
    score: 90,
    feedback: 'Clear',
  });

describe('someone who closes the tab and opens the link again', () => {
  it('keeps their game score and goes on scoring as one person', () => {
    let state = step(answer(quiz(), laptop).state, 'game.reveal');
    state = enter(leave(state, laptop), phone);
    expect(shared(state).game.scores).toEqual([
      { participantId: phone.userId, score: 100 },
    ]);
    state = step(state, 'game.next');
    state = step(answer(state, phone).state, 'game.reveal');
    expect(shared(state).game.scores).toEqual([
      { participantId: phone.userId, score: 200 },
    ]);
  });

  it('keeps their answers and takes a grade under the old id', () => {
    const { state: open, itemId } = assessment();
    let state = close(submit(open, laptop, itemId, 'Because').state);
    state = enter(leave(state, laptop), phone);
    expect(mine(state, phone).assessment[itemId]?.answer).toBe('Because');
    // The room hasn't stored the move yet, so the grader's screen still names
    // the device that left.
    const graded = grade(state, laptop.userId, itemId);
    expect(hosted(graded.state).assessment.responses).toMatchObject([
      { participantId: phone.userId, answer: 'Because', score: 90 },
    ]);
  });

  it('refuses a grade under the old id once graders have the new one', () => {
    const { state: open, itemId } = assessment();
    const given = submit(open, laptop, itemId, 'Because').state;
    const state = close(enter(leave(given, laptop), phone));
    const late = grade(state, laptop.userId, itemId);
    expect(late.reply).toMatchObject(error('activity_response_not_found'));
    const [response] = hosted(late.state).assessment.responses;
    expect(response).toMatchObject({ participantId: phone.userId });
    expect(response?.score).toBeUndefined();
    const again = grade(late.state, phone.userId, itemId);
    expect(hosted(again.state).assessment.responses).toMatchObject([
      { participantId: phone.userId, answer: 'Because', score: 90 },
    ]);
  });

  it('keeps a grade given before the move', () => {
    const { state: open, itemId } = assessment();
    const closed = close(submit(open, laptop, itemId, 'Because').state);
    const graded = grade(closed, laptop.userId, itemId).state;
    const moved = enter(leave(graded, laptop), phone);
    expect(hosted(moved).assessment.responses).toMatchObject([
      { participantId: phone.userId, score: 90, feedback: 'Clear' },
    ]);
  });

  it('keeps known flashcards, the icebreaker reply and a Parley role', () => {
    let { state } = action(enter(room(), laptop), host, {
      kind: 'flashcards.set',
      cards: [{ front: 'Q', back: 'A' }],
    });
    const cardId = shared(state).flashcards.cards[0]!.id;
    state = action(state, laptop, {
      kind: 'flashcards.mark',
      cardId,
      known: true,
    }).state;
    state = action(state, host, {
      kind: 'icebreaker.prompt',
      text: 'Hi?',
    }).state;
    const promptId = shared(state).icebreaker.promptId;
    state = action(state, laptop, {
      kind: 'icebreaker.respond',
      promptId,
      text: 'Hello',
    }).state;
    state = {
      ...state,
      liveActivities: {
        ...state.liveActivities!,
        parley: {
          scenario: null,
          scenarioId: null,
          claims: [{ participantId: laptop.userId, role: 'Buyer' }],
        },
      },
    };
    state = enter(leave(state, laptop), phone);
    expect(mine(state, phone)).toMatchObject({
      flashcards: { known: [cardId] },
      icebreaker: { promptId, text: 'Hello' },
    });
    expect(read(state, phone).state.liveActivities?.parley?.claims).toEqual([
      { participantId: phone.userId, role: 'Buyer' },
    ]);
  });

  it('tells the room and its managers the new id once', () => {
    const { state: open, itemId } = assessment();
    const state = enter(
      leave(submit(open, laptop, itemId, 'Because').state, laptop),
      phone
    );
    const first = read(state, phone);
    expect(first.broadcast).toMatchObject([{ type: 'activity.snapshot' }]);
    expect(first.toManagers).toMatchObject([
      {
        host: {
          assessment: { responses: [{ participantId: phone.userId }] },
        },
      },
    ]);
    const second = read(first.state, phone);
    expect(second.state).toBe(first.state);
    expect(second.broadcast).toEqual([]);
  });
});

describe('one person on two devices', () => {
  it('answers a game round once, on either device', () => {
    const state = enter(quiz(), phone);
    const first = answer(state, laptop, 0);
    // The phone learns of the answer given on the laptop.
    expect(first.direct).toMatchObject([
      { userId: phone.userId, message: { mine: { game: { choice: 0 } } } },
    ]);
    const second = answer(first.state, phone, 1);
    expect(shared(second.state).game.answered).toBe(1);
    expect(mine(second.state, phone).game.choice).toBe(0);
    expect(shared(step(second.state, 'game.reveal')).game.scores).toEqual([
      { participantId: laptop.userId, score: 100 },
    ]);
  });

  it('replaces the assessment answer given on the other device', () => {
    const { state: open, itemId } = assessment();
    let state = submit(enter(open, phone), laptop, itemId, 'First').state;
    state = submit(state, phone, itemId, 'Second').state;
    expect(shared(state).assessment.counts[itemId]).toBe(1);
    expect(hosted(state).assessment.responses).toMatchObject([
      { participantId: laptop.userId, answer: 'Second', revision: 1 },
    ]);
  });
});

it('keeps different accounts and anonymous guests apart', () => {
  const { state: open, itemId } = assessment();
  const friend = {
    ...guest,
    userId: crypto.randomUUID(),
    accountId: crypto.randomUUID(),
  };
  const anonymous = {
    ...guest,
    userId: crypto.randomUUID(),
    guest: true as const,
  };
  let state = enter(enter(open, friend), anonymous);
  for (const token of [laptop, friend, anonymous])
    state = submit(state, token, itemId, token.userId).state;
  expect(shared(state).assessment.counts[itemId]).toBe(3);
  // A guest who leaves is nobody's other device.
  state = enter(leave(leave(state, anonymous), friend), phone);
  expect(mine(state, phone).assessment[itemId]?.answer).toBe(laptop.userId);
  expect(hosted(state).assessment.responses).toHaveLength(3);
});

it('never shows an account id to the room or its managers', () => {
  const { state: open, itemId } = assessment();
  const given = submit(enter(open, phone), laptop, itemId, 'Because');
  const back = read(leave(given.state, laptop), phone);
  for (const sent of [given, back, read(given.state, cohost)])
    expect(
      JSON.stringify([sent.reply, sent.broadcast, sent.direct, sent.toManagers])
    ).not.toContain(account);
});

it('reads answers stored before the room linked devices', () => {
  const { state: open, itemId } = assessment();
  const given = submit(open, laptop, itemId, 'Because').state;
  const { accounts: _accounts, ...stored } = given.liveActivities!;
  const old = enter({ ...given, liveActivities: stored }, phone);
  expect(mine(old, phone).assessment[itemId]?.answer).toBe('Because');
  const state = submit(old, phone, itemId, 'Changed').state;
  expect(hosted(state).assessment.responses).toMatchObject([
    { participantId: laptop.userId, answer: 'Changed' },
  ]);
});
