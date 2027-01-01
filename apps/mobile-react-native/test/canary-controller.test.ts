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
import { FakeChallenge, json } from './fakes';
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

test.each([403, 404])('%d shows nothing about it', async (status) => {
  const server = new CanaryServer();
  const { canary, state } = await shown(server);
  server.canaryRule = () => json({}, status);
  await canary.load();
  expect(state()).toMatchObject({
    supported: false,
    status: null,
    failure: null,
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

test('a late read does not undo an answer', async () => {
  const server = new CanaryServer();
  const { canary, state, invitation } = await shown(server);
  let arrive = () => {};
  const late = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  server.canaryRule = async (path, next) => {
    const answer = next();
    if (!isAnswer(path)) await late;
    return answer;
  };
  const reading = canary.load();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await canary.answer('accept', invitation);
  arrive();
  await reading;
  expect(state()).toMatchObject({
    load: 'ready',
    status: { invitation: { state: 'active' } },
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
