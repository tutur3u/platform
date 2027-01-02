// Synthetic fixtures only. No real people or accounts.
import { AccountSettingsApi } from '../src/data/account-settings-api';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import { workspaceAccess } from '../src/data/workspace-access';
import { AccountSettingsController } from '../src/state/account-settings-controller';
import { AccountServer } from './account-settings-server';
import { FakeChallenge, json } from './fakes';
import { FakeEntry } from './kept-entry';

function open(server = new AccountServer()) {
  const account = new AbortController();
  const ended = jest.fn();
  const datesChanged = jest.fn();
  const access = workspaceAccess(
    {
      apiBase: 'https://platform.example.test/',
      tasksBase: 'https://tasks.example.test/',
      financeBase: 'https://finance.example.test/',
      calendarBase: 'https://calendar.example.test/',
      token: async () => 'token-1',
      fetch: server.fetch,
      challenge: new FakeChallenge(),
      newId: () => 'new-id',
      keptAdds: new KeptAdds(new FakeEntry()),
      keptEntries: new KeptEntries(new FakeEntry()),
    },
    { userId: 'user-1', signal: account.signal, sessionEnded: ended }
  );
  const settings = new AccountSettingsController({
    api: new AccountSettingsApi(access),
    signal: account.signal,
    onSessionEnded: access.sessionEnded,
    onDatesChanged: datesChanged,
  });
  return { server, settings, account, ended, datesChanged };
}

/** Holds the first request with this method until `release` is called. */
function holdFirst(server: AccountServer, method: string) {
  let release = () => {};
  let held = false;
  server.rule = async (request, next) => {
    const answer = next();
    if (request.method === method && !held) {
      held = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return answer;
  };
  return () => release();
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

test('reads the settings and sends only what changed', async () => {
  const { server, settings, datesChanged } = open();
  await settings.loadDates();
  expect(settings.getSnapshot().dates).toEqual({
    load: 'ready',
    failure: null,
    value: { timeZone: 'auto', firstDay: 'auto', timeFormat: 'auto' },
  });
  expect(await settings.saveDates({ timeZone: 'Asia/Tokyo' })).toBeNull();
  expect(server.changes).toEqual([
    {
      path: '/api/v1/users/calendar-settings',
      body: { timezone: 'Asia/Tokyo' },
    },
  ]);
  expect(settings.getSnapshot().dates.value?.timeZone).toBe('Asia/Tokyo');
  expect(datesChanged).toHaveBeenCalledTimes(1);
});

test('shows a setting only once the server has it, one change at a time', async () => {
  const { server, settings } = open();
  await settings.loadDates();
  const release = holdFirst(server, 'PATCH');
  const first = settings.saveDates({ firstDay: 'monday' });
  await settled();
  expect(settings.getSnapshot()).toMatchObject({
    saving: true,
    dates: { value: { firstDay: 'auto' } },
  });
  expect(await settings.saveDates({ firstDay: 'sunday' })).toMatchObject({
    failure: 'stopped',
  });
  release();
  expect(await first).toBeNull();
  expect(server.changes).toHaveLength(1);
  expect(settings.getSnapshot()).toMatchObject({
    saving: false,
    dates: { value: { firstDay: 'monday' } },
  });
});

test('a read from before a change does not undo it', async () => {
  const { server, settings } = open();
  await settings.loadDates();
  const release = holdFirst(server, 'GET');
  const early = settings.loadDates();
  await settled();
  expect(await settings.saveDates({ firstDay: 'monday' })).toBeNull();
  release();
  await early;
  expect(settings.getSnapshot().dates).toMatchObject({
    load: 'ready',
    value: { firstDay: 'monday' },
  });
});

test.each([true, false])(
  'after a lost answer it looks, and never sends again (arrived: %s)',
  async (arrived) => {
    const { server, settings, datesChanged } = open();
    await settings.loadDates();
    server.rule = ({ method }, next) => {
      if (method === 'GET') return next();
      if (arrived) next();
      throw new TypeError('lost');
    };
    const problem = await settings.saveDates({ firstDay: 'monday' });
    expect(server.changes).toHaveLength(1);
    expect(datesChanged).toHaveBeenCalledTimes(arrived ? 1 : 0);
    if (arrived) expect(problem).toBeNull();
    else expect(problem).toMatchObject({ failure: 'unconfirmed' });
    expect(settings.getSnapshot().dates.value?.firstDay).toBe(
      arrived ? 'monday' : 'auto'
    );
  }
);

test('saves the names that changed, and says when the server takes the next', async () => {
  const { server, settings } = open();
  await settings.loadProfile();
  expect(await settings.saveNames({ fullName: 'Robin Example' })).toBeNull();
  expect(server.changes).toEqual([]);

  server.rule = ({ path }, next) =>
    path.endsWith('/full-name')
      ? { ...json({ message: 'no' }, 429), headers: { 'retry-after': '90' } }
      : next();
  expect(
    await settings.saveNames({ displayName: 'Rob', fullName: 'Rob Example' })
  ).toEqual({ failure: 'rateLimited', retryAfter: 90, name: 'fullName' });
  expect(server.changes).toEqual([
    { path: '/api/v1/users/me/profile', body: { display_name: 'Rob' } },
    { path: '/api/v1/users/me/full-name', body: { full_name: 'Rob Example' } },
  ]);
  // The first one was saved, and stays.
  expect(settings.getSnapshot().profile.value).toMatchObject({
    displayName: 'Rob',
    fullName: 'Robin Example',
  });

  server.rule = () => json({ retryAfter: 1_209_600 }, 429);
  expect(await settings.saveNames({ displayName: 'Robin' })).toEqual({
    failure: 'rateLimited',
    retryAfter: 1_209_600,
  });
});

test('an ended session is said once, and nothing follows the account', async () => {
  const { server, settings, account, ended } = open();
  await settings.loadProfile();
  server.rule = () => json({}, 401);
  await settings.loadDates();
  expect(ended).toHaveBeenCalledTimes(1);

  server.rule = null;
  const before = settings.getSnapshot();
  const count = server.requests.length;
  account.abort();
  await settings.loadProfile();
  expect(await settings.saveNames({ displayName: 'Other' })).toMatchObject({
    failure: 'stopped',
  });
  expect(server.requests).toHaveLength(count);
  expect(settings.getSnapshot()).toBe(before);
  expect(ended).toHaveBeenCalledTimes(1);
});
