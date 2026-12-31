// The account, its profile and its settings in the whole app.
// Synthetic fixtures only. No real people or accounts.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { accountChangeProblem } from '../src/connected/account/accountMessages';
import { goBack } from '../src/connected/shell/backSteps';
import { AccountServer } from './account-settings-server';
import { FakeAuth, json, renderApp } from './fakes';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const back = () => act(async () => void goBack());

async function open(page: 'openProfile' | 'openSettings') {
  const server = new AccountServer();
  const auth = new FakeAuth({ id: 'user-1', email: 'p@example.test' });
  await renderApp({ auth, backend: server });
  await screen.findByText('Task t-mine');
  await press('openAccount');
  await screen.findByText('Robin');
  await press(page);
  return server;
}

test('chooses the first day, and keeps the sheet open when it is not saved', async () => {
  const server = await open('openSettings');
  await fireEvent.press(await screen.findByTestId('setting-firstDay'));
  server.rule = (request, next) =>
    request.method === 'PATCH' ? json({}, 500) : next();
  await press('choice-monday');
  expect(await screen.findByText(/Not confirmed/)).toBeOnTheScreen();
  server.rule = null;
  await press('choice-monday');
  expect(screen.queryByTestId('choice-monday')).toBeNull();
  expect(screen.getByText('Monday')).toBeOnTheScreen();
  expect(server.dates.first_day_of_week).toBe('monday');
});

test('chooses a time zone', async () => {
  const server = await open('openSettings');
  await fireEvent.press(await screen.findByTestId('setting-timeZone'));
  await press('timezone-option-auto');
  expect(server.dates.timezone).toBe('auto');
  expect(screen.queryByTestId('timezone-option-auto')).toBeNull();
  await back();
  expect(screen.getByTestId('accountScreen')).toBeOnTheScreen();
});

test('changes the name, and asks before typed text is lost', async () => {
  const server = await open('openProfile');
  const type = (text: string) =>
    fireEvent.changeText(screen.getByTestId('profile-displayName'), text);
  await type('  ');
  expect(screen.getByText('Display name cannot be empty')).toBeOnTheScreen();
  await press('profile-save');
  expect(server.changes).toEqual([]);

  await type(' Rob ');
  await back();
  expect(screen.getByText('Discard unsaved changes?')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Keep editing'));

  server.rule = (request, next) =>
    request.method === 'PATCH' ? json({ retryAfter: 172_800 }, 429) : next();
  await press('profile-save');
  expect(screen.getByText('Not saved. Try again in 2 days.')).toBeOnTheScreen();
  expect(screen.getByTestId('profile-displayName').props.value).toBe(' Rob ');

  server.rule = null;
  await press('profile-save');
  expect(server.changes.at(-1)?.body).toEqual({ display_name: 'Rob' });
  expect(screen.getByTestId('accountScreen')).toBeOnTheScreen();
  expect(screen.getByText('Rob')).toBeOnTheScreen();
});

test('says which name was not saved when the other one was', async () => {
  const server = await open('openProfile');
  await fireEvent.changeText(screen.getByTestId('profile-displayName'), 'Rob');
  await fireEvent.changeText(screen.getByTestId('profile-fullName'), 'Rob E');
  server.rule = (request, next) =>
    request.path.endsWith('/full-name') ? json({}, 403) : next();
  await press('profile-save');
  expect(await screen.findByText(/^Full name: Not saved\./)).toBeOnTheScreen();
  expect(server.profile.display_name).toBe('Rob');
  expect(screen.getByTestId('profile-fullName').props.value).toBe('Rob E');

  // Nothing else was saved this time, but it is the only one left.
  await press('profile-save');
  expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
  expect(server.changes).toHaveLength(3);
});

test('a profile that cannot be read can be tried again', async () => {
  const server = await open('openProfile');
  await back();
  await back();
  server.profile = {};
  await press('openAccount');
  await press('openProfile');
  // What was read before stays, with a word about it.
  expect(await screen.findByTestId('screen-error-banner')).toBeOnTheScreen();
  expect(screen.getByTestId('profile-fullName').props.value).toBe(
    'Robin Example'
  );
});

test.each([
  [30, 'Not saved. Try again in 1 minute.'],
  [3600, 'Not saved. Try again in 60 minutes.'],
  [7200, 'Not saved. Try again in 2 hours.'],
  [1_209_600, 'Not saved. Try again in 14 days.'],
])('says how long to wait after %s seconds', (retryAfter, text) => {
  expect(
    accountChangeProblem({ failure: 'rateLimited', retryAfter }, 'en')
  ).toBe(text);
});
