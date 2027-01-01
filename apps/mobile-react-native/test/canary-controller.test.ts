// Reading and answering the invitation to desktop Canary.
// Synthetic fixtures only. No real people, accounts or invitations.
import {
  CanaryInvitationApi,
  type CanaryInvitation,
} from '../src/data/canary-invitation-api';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import { workspaceAccess } from '../src/data/workspace-access';
import { CanaryController } from '../src/state/canary-controller';
import { active, CanaryServer, invited, isAnswer } from './canary-server';
import { FakeChallenge, type FakeResponse, json } from './fakes';
import { FakeEntry } from './kept-entry';

/** What one account sees on this phone. */
function open(server: CanaryServer, userId = 'user-1') {
  const life = new AbortController();
  const ended = jest.fn();
  const access = workspaceAccess(
    {
      apiBase: 'https://platform.example.test',
      tasksBase: 'https://tasks.example.test',
      financeBase: 'https://finance.example.test',
      calendarBase: 'https://calendar.example.test',
      token: async () => 'token-1',
      fetch: server.fetch,
      challenge: new FakeChallenge(),
      newId: () => 'new-1',
      keptAdds: new KeptAdds(new FakeEntry()),
      keptEntries: new KeptEntries(new FakeEntry()),
    },
    { userId, signal: life.signal, sessionEnded: ended }
  );
  const canary = new CanaryController({
    api: new CanaryInvitationApi(access, userId),
    signal: access.signal,
    onSessionEnded: access.sessionEnded,
  });
  return { canary, state: canary.getSnapshot, life, ended };
}

async function shown(server: CanaryServer) {
  const app = open(server);
  await app.canary.load();
  const invitation = app.state().status?.invitation;
  if (!invitation) throw new Error('no invitation');
  return { ...app, invitation };
}

const lose = () => {
  throw new Error('no network');
};

test.each([
  ['accept', invited(), 'invited', { state: 'active' }, 'invitation'],
  ['decline', invited(), 'invited', null, null],
  ['leave', active(), 'active', null, null],
] as const)(
  '%s sends the state the person saw, once',
  async (answer, before, expectedState, after, access) => {
    const server = new CanaryServer();
    server.invitation = before;
    const { canary, state, invitation } = await shown(server);
    await Promise.all([
      canary.answer(answer, invitation),
      canary.answer(answer, invitation),
    ]);
    expect(server.answers).toEqual([
      { id: 'invitation-1', action: answer, expectedState },
    ]);
    const { status, ...rest } = state();
    expect(rest).toMatchObject({ problem: null, answering: null });
    expect(status?.access).toBe(access);
    if (after) expect(status?.invitation).toMatchObject(after);
    else expect(status?.invitation).toBeNull();
  }
);

test('sends the token to its own server, and no cookies', async () => {
  const server = new CanaryServer();
  const { canary, invitation } = await shown(server);
  await canary.answer('accept', invitation);
  expect(server.canaryRequests).toHaveLength(2);
  for (const { url, init } of server.canaryRequests) {
    expect(url).toMatch(/^https:\/\/platform\.example\.test\//);
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    const headers = new Headers(init.headers);
    expect(headers.get('authorization')).toBe('Bearer token-1');
    expect(headers.has('cookie')).toBe(false);
  }
});

test('another device was faster, and the person decides again', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.invitation = active();
  await canary.answer('decline', invitation);
  expect(state()).toMatchObject({
    problem: 'conflict',
    status: { invitation: { state: 'active', answers: ['leave'] } },
  });
  // An answer to what is not on the screen any more goes nowhere.
  await canary.answer('decline', invitation);
  expect(server.answers).toHaveLength(1);
});

test('the same answer from another device needs no second one', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.invitation = active();
  await canary.answer('accept', invitation);
  expect(state()).toMatchObject({
    problem: null,
    status: { invitation: { state: 'active' } },
  });
});

test('a new invitation is not taken for the one that was answered', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.invitation = active({ id: 'invitation-2' });
  await canary.answer('accept', invitation);
  expect(state().problem).toBe('conflict');
  expect(state().status?.invitation?.id).toBe('invitation-2');
});

test.each([
  ['that got there is not repeated', true, null],
  ['that never got there is said', false, 'unconfirmed'],
] as const)('a lost answer %s', async (_, arrives, problem) => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.canaryRule = (path, next) => {
    if (!isAnswer(path)) return next();
    if (arrives) next();
    return lose();
  };
  await canary.answer('accept', invitation);
  expect(state().problem).toBe(problem);
  expect(state().status?.invitation?.state).toBe(
    arrives ? 'active' : 'invited'
  );
  server.canaryRule = null;
  await canary.load();
  expect(server.answers).toHaveLength(1);
});

test('without a connection nothing is answered, then or later', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.canaryRule = lose;
  await canary.answer('accept', invitation);
  expect(state()).toMatchObject({
    problem: 'unconfirmed',
    failure: 'offline',
    status: { invitation: { state: 'invited' } },
  });
  // What is shown may be out of date, so it cannot be answered.
  await canary.answer('accept', invitation);
  expect(server.answers).toHaveLength(1);
  server.canaryRule = null;
  await canary.load();
  expect(state().failure).toBeNull();
  expect(server.answers).toHaveLength(1);
});

test('while Canary is paused the server takes no acceptance', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.invitation = invited({ available: false, actions: ['decline'] });
  await canary.answer('accept', invitation);
  expect(state()).toMatchObject({
    problem: 'conflict',
    status: { invitation: { available: false, answers: ['decline'] } },
  });
});

test.each([
  [403, 'forbidden'],
  [404, 'gone'],
] as const)('%d to an answer hides it as %s', async (status, hidden) => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.canaryRule = (path, next) =>
    isAnswer(path) ? json({}, status) : next();
  await canary.answer('accept', invitation);
  expect(state()).toMatchObject({
    hidden,
    status: null,
    failure: null,
    problem: null,
    answering: null,
  });
  expect(server.canaryRequests).toHaveLength(2);
});

describe('429', () => {
  const tooMany = (seconds?: number): FakeResponse => ({
    ...json({}, 429),
    ...(seconds && { headers: { 'retry-after': String(seconds) } }),
  });
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  test.each([
    [90, 90],
    [undefined, 60],
  ])('to a read with %p waits %d seconds', async (header, seconds) => {
    const server = new CanaryServer();
    const { canary, state, life, invitation } = await shown(server);
    server.canaryRule = () => tooMany(header);
    await canary.load();
    expect(state()).toMatchObject({ failure: 'rateLimited', wait: seconds });
    const { length } = server.canaryRequests;
    await jest.advanceTimersByTimeAsync((seconds - 1) * 1000);
    canary.expire();
    await canary.load();
    await canary.answer('accept', invitation);
    expect(server.canaryRequests).toHaveLength(length);
    expect(state()).toMatchObject({ load: 'failed', failure: 'rateLimited' });

    server.canaryRule = null;
    await jest.advanceTimersByTimeAsync(1000);
    expect(server.canaryRequests).toHaveLength(length + 1);
    expect(state()).toMatchObject({ load: 'ready', failure: null, wait: null });
    life.abort();
  });

  test('to an answer waits, and the person presses again', async () => {
    const server = new CanaryServer();
    const { canary, state, life, invitation } = await shown(server);
    server.canaryRule = (path, next) => (isAnswer(path) ? tooMany(30) : next());
    await canary.answer('accept', invitation);
    expect(state()).toMatchObject({ problem: 'rateLimited', wait: 30 });
    await canary.answer('accept', invitation);
    expect(server.answers).toHaveLength(1);
    server.canaryRule = null;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(state()).toMatchObject({ problem: null, wait: null });
    expect(server.answers).toHaveLength(1);
    await canary.answer('accept', invitation);
    expect(server.answers).toHaveLength(2);
    expect(state().status?.invitation?.state).toBe('active');
    life.abort();
  });

  describe('longer than one timer can measure', () => {
    const LONGEST = 2 ** 31 - 1;
    const SECONDS = 30 * 24 * 60 * 60;

    async function longWait() {
      const server = new CanaryServer();
      const app = await shown(server);
      server.canaryRule = () => tooMany(SECONDS);
      await app.canary.load();
      server.canaryRule = null;
      const { length } = server.canaryRequests;
      await jest.advanceTimersByTimeAsync(LONGEST);
      expect(server.canaryRequests).toHaveLength(length);
      expect(app.state()).toMatchObject({
        failure: 'rateLimited',
        wait: SECONDS,
      });
      expect(jest.getTimerCount()).toBe(1);
      return { ...app, server, length };
    }

    test('lasts until its end', async () => {
      const { server, canary, state, life, length } = await longWait();
      await canary.load();
      await jest.advanceTimersByTimeAsync(SECONDS * 1000 - LONGEST - 1);
      expect(server.canaryRequests).toHaveLength(length);
      await jest.advanceTimersByTimeAsync(1);
      expect(server.canaryRequests).toHaveLength(length + 1);
      expect(state()).toMatchObject({
        load: 'ready',
        failure: null,
        wait: null,
      });
      expect(jest.getTimerCount()).toBe(0);
      life.abort();
    });

    test('ends with the account', async () => {
      const { server, life, length } = await longWait();
      life.abort();
      expect(jest.getTimerCount()).toBe(0);
      await jest.advanceTimersByTimeAsync(SECONDS * 1000);
      expect(server.canaryRequests).toHaveLength(length);
    });
  });

  test('ends with the account', async () => {
    const server = new CanaryServer();
    const { canary, life } = await shown(server);
    server.canaryRule = () => tooMany(30);
    await canary.load();
    life.abort();
    expect(jest.getTimerCount()).toBe(0);
  });
});

test('answers nothing while the server is read again', async () => {
  const server = new CanaryServer();
  const { canary, invitation } = await shown(server);
  canary.expire();
  await canary.answer('accept', invitation);
  const reading = canary.load();
  await canary.answer('accept', invitation);
  expect(server.answers).toEqual([]);
  await reading;
  await canary.answer('accept', invitation);
  expect(server.answers).toHaveLength(1);
});

describe('the server of these tests answers as the contract says', () => {
  const other = { id: 'invitation-2' };
  const off = { available: false };
  test.each([
    ['accept', 'open', invited(), 200, 'accepted', 'active'],
    ['decline', 'open', invited(), 200, 'declined', null],
    ['leave', 'open', invited(), 409, 'changed', 'invited'],
    ['accept', 'accepted', active(), 200, 'accepted', 'active'],
    ['decline', 'accepted', active(), 409, 'changed', 'active'],
    ['leave', 'accepted', active(), 200, 'left', null],
    ['accept', 'gone', null, 409, 'changed', null],
    ['decline', 'gone', null, 200, 'declined', null],
    ['leave', 'gone', null, 200, 'left', null],
    ['accept', 'replaced', invited(other), 409, 'changed', 'invited'],
    ['decline', 'replaced', invited(other), 409, 'changed', 'invited'],
    ['leave', 'replaced', active(other), 409, 'changed', 'active'],
    ['accept', 'paused', invited(off), 409, 'unavailable', 'invited'],
    ['decline', 'paused', invited(off), 200, 'declined', null],
    ['leave', 'paused', active(off), 200, 'left', null],
  ] as const)('%s, %s', async (action, _, invitation, status, says, state) => {
    const server = new CanaryServer();
    server.invitation = invitation;
    const answer = await server.fetch(
      'https://platform.example.test/api/v1/desktop/canary-invitation/answer',
      {
        method: 'POST',
        body: JSON.stringify({
          id: 'invitation-1',
          action,
          expectedState: action === 'leave' ? 'active' : 'invited',
        }),
      }
    );
    const body = JSON.parse(await answer.text());
    expect(answer.status).toBe(status);
    expect(status === 200 ? body.outcome : body.code).toBe(says);
    expect(body.status.invitation?.state ?? null).toBe(state);
  });

  test('a state that does not belong to the answer is wrong input', async () => {
    const server = new CanaryServer();
    const answer = await server.fetch(
      'https://platform.example.test/api/v1/desktop/canary-invitation/answer',
      {
        method: 'POST',
        body: JSON.stringify({
          id: 'invitation-1',
          action: 'leave',
          expectedState: 'invited',
        }),
      }
    );
    expect(answer.status).toBe(400);
  });
});

test.each([
  [403, 'forbidden'],
  [404, 'gone'],
] as const)('%d to a read hides it as %s', async (status, hidden) => {
  const server = new CanaryServer();
  const { canary, state } = await shown(server);
  server.canaryRule = () => json({}, status);
  await canary.load();
  expect(state()).toMatchObject({
    hidden,
    status: null,
    failure: null,
  });
});

describe('an earlier read whose answer comes last', () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  /** Two reads at once. The second one is answered with `newer`. */
  async function overlap(newer: FakeResponse | null) {
    const server = new CanaryServer();
    const app = await shown(server);
    const waiting: ((answer: FakeResponse | null) => void)[] = [];
    server.canaryRule = async (_, next) =>
      (await new Promise<FakeResponse | null>((resolve) =>
        waiting.push(resolve)
      )) ?? next();
    const reads = [app.canary.load(), app.canary.load()];
    await jest.advanceTimersByTimeAsync(0);
    expect(waiting).toHaveLength(2);
    waiting[1]?.(newer);
    await reads[1];
    const late = async (answer: FakeResponse) => {
      server.canaryRule = null;
      waiting[0]?.(answer);
      await reads[0];
    };
    return { ...app, server, late };
  }
  const tooMany = (seconds: number): FakeResponse => ({
    ...json({}, 429),
    headers: { 'retry-after': String(seconds) },
  });

  test.each([
    [401, json({ code: 'sign_in' }, 401)],
    [403, json({}, 403)],
    [404, json({}, 404)],
    [429, tooMany(90)],
    [503, json({}, 503)],
  ])('%d changes nothing', async (_, answer) => {
    const { state, ended, late, canary, invitation, server } =
      await overlap(null);
    const before = state();
    expect(before).toMatchObject({ load: 'ready', failure: null, wait: null });
    await late(answer);
    expect(state()).toBe(before);
    expect(ended).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    await canary.answer('accept', invitation);
    expect(server.answers).toHaveLength(1);
  });

  test.each([
    ['a shorter wait leaves the longer one', 90, 30],
    ['a longer wait holds', 30, 90],
  ])('%s', async (_, newer, older) => {
    const { server, canary, state, life, late } = await overlap(tooMany(newer));
    expect(state()).toMatchObject({ failure: 'rateLimited', wait: newer });
    await late(tooMany(older));
    expect(state()).toMatchObject({ failure: 'rateLimited', wait: 90 });
    const { length } = server.canaryRequests;
    await jest.advanceTimersByTimeAsync(89_000);
    await canary.load();
    expect(server.canaryRequests).toHaveLength(length);
    await jest.advanceTimersByTimeAsync(1000);
    expect(server.canaryRequests).toHaveLength(length + 1);
    expect(state()).toMatchObject({ load: 'ready', failure: null, wait: null });
    life.abort();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('an extended wait that is very long is measured once', async () => {
    const longest = 2 ** 31 - 1;
    const { server, state, life, late } = await overlap(tooMany(2_200_000));
    await late(tooMany(2_592_000));
    const { length } = server.canaryRequests;
    await jest.advanceTimersByTimeAsync(longest);
    // The timer of the shorter wait is not set again.
    expect(jest.getTimerCount()).toBe(1);
    expect(state().wait).toBe(2_592_000);
    await jest.advanceTimersByTimeAsync(2_592_000_000 - longest);
    expect(server.canaryRequests).toHaveLength(length + 1);
    expect(state().wait).toBeNull();
    life.abort();
  });

  test('401 does not end the session during a wait', async () => {
    const { state, ended, life, late } = await overlap(tooMany(30));
    await late(json({ code: 'sign_in' }, 401));
    expect(ended).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ failure: 'rateLimited', wait: 30 });
    life.abort();
  });
});

test.each(['read', 'answer'] as const)(
  '401 to the %s of an account that left ends no session',
  async (kind) => {
    const server = new CanaryServer();
    const { canary, life, ended, invitation } = await shown(server);
    server.canaryRule = () => {
      life.abort();
      return json({ code: 'sign_in' }, 401);
    };
    await (kind === 'read'
      ? canary.load()
      : canary.answer('accept', invitation));
    expect(ended).not.toHaveBeenCalled();
  }
);

test('an answer that was lost, and then a refusal, hides it', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.canaryRule = (path) => (isAnswer(path) ? lose() : json({}, 403));
  await canary.answer('accept', invitation);
  expect(state()).toMatchObject({
    hidden: 'forbidden',
    status: null,
    problem: null,
    answering: null,
  });
});

test('503 keeps what was read, as out of date', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  server.canaryRule = () => json({}, 503);
  await canary.load();
  expect(state()).toMatchObject({
    failure: 'unavailable',
    status: { invitation: { id: 'invitation-1' } },
  });
  await canary.answer('accept', invitation);
  expect(server.answers).toEqual([]);
});

test.each(['sign_in', 'second_step'])(
  '401 with %s asks for the sign-in',
  async (code) => {
    const server = new CanaryServer();
    server.canaryRule = () => json({ code }, 401);
    const { canary, ended } = open(server);
    await canary.load();
    expect(ended).toHaveBeenCalled();
  }
);

describe('another account', () => {
  test('its invitation is never shown', async () => {
    const server = new CanaryServer();
    const { canary, state } = await shown(server);
    server.accountId = 'user-2';
    await canary.load();
    expect(state()).toMatchObject({ status: null, failure: 'malformed' });
  });

  test('what it gets in an answer is not shown either', async () => {
    const server = new CanaryServer();
    const { canary, state, invitation } = await shown(server);
    server.canaryRule = (path, next) => {
      if (isAnswer(path)) server.accountId = 'user-2';
      return next();
    };
    await canary.answer('accept', invitation);
    expect(state()).toMatchObject({ status: null, failure: 'malformed' });
  });

  test('nothing changes on the screen once the account left', async () => {
    const server = new CanaryServer();
    const { canary, state, life, invitation } = await shown(server);
    server.canaryRule = (_, next) => {
      life.abort();
      return next();
    };
    await canary.answer('accept', invitation);
    expect(state().status?.invitation?.state).toBe('invited');
    await canary.load();
    expect(server.canaryRequests).toHaveLength(2);
  });
});

describe('what this version does not know', () => {
  const read = async (
    invitation: Record<string, unknown>
  ): Promise<CanaryInvitation | null | undefined> => {
    const server = new CanaryServer();
    server.invitation = invitation;
    const { canary, state } = open(server);
    await canary.load();
    return state().status?.invitation;
  };

  test('a state has no answers', async () => {
    expect(await read(invited({ state: 'queued' }))).toMatchObject({
      state: null,
      answers: [],
    });
  });

  test('an action is left out, and so is one of another state', async () => {
    const actions = ['postpone', 'leave', 'decline'];
    expect(await read(invited({ actions }))).toMatchObject({
      answers: ['decline'],
    });
  });

  test('an invitation without its end is not shown', async () => {
    expect(await read(invited({ endsAt: null }))).toBeUndefined();
  });
});
