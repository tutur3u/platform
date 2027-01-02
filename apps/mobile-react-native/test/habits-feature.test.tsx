import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { HabitsFeature } from '../src/connected/habits/HabitsFeature';
import { KeptEntries } from '../src/data/kept-entries';
import { en, type Locale, vi } from '../src/l10n';
import { parseWorkspace } from '../src/logic/workspace';
import { ThemeProvider } from '../src/ui';
import { json, workspaceJson } from './fakes';
import { HabitsServer, ME, OTHER, WS } from './habits-server';

const workspace = { ...parseWorkspace(workspaceJson(WS)), personal: false };

const page = (
  server: HabitsServer,
  locale: Locale = 'en',
  personal = false
) => {
  const clock = () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' });
  return (
    <ThemeProvider mode="light" reducedMotion>
      <HabitsFeature
        workspace={{ ...workspace, personal }}
        api={server.access()}
        locale={locale}
        clock={clock}
      />
    </ThemeProvider>
  );
};

function twoHabits() {
  const server = new HabitsServer();
  server.habit('water', {
    name: 'Water',
    target_value: 2000,
    input_schema: [
      { key: 'value', label: 'Water', type: 'number', unit: 'ml' },
    ],
  });
  server.check('read', { name: 'Reading' });
  return server;
}

/** Opens the habits that are done, which wait a moment before they move. */
const showDone = async () =>
  fireEvent.press(
    await screen.findByTestId('habits-completed', {}, { timeout: 5000 })
  );

test("lists habits with today's state and streak", async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500);
  server.entry('read', '2026-06-10', true);
  await render(page(server));
  expect(await screen.findByText('1.5 / 2 L')).toBeTruthy();
  expect(screen.getByText('1 of 2 done today')).toBeTruthy();
  expect(screen.getByText('Next: Water')).toBeTruthy();
  expect(screen.getByText('500 ml left')).toBeTruthy();
  // What is done makes room for what is not.
  expect(screen.queryByText('Reading')).toBeNull();
  await showDone();
  expect(screen.getByText('Done')).toBeTruthy();
  expect(
    await screen.findByText(/^Week: 1 of .* · 1 day in a row$/)
  ).toBeTruthy();
});

test('says the same in Vietnamese', async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500);
  await render(page(server, 'vi'));
  expect(await screen.findByText('1,5 / 2 L')).toBeTruthy();
  expect(screen.getByText(vi.habitDayNotDone)).toBeTruthy();
  expect(screen.getByText('Còn 500 ml')).toBeTruthy();
});

test('opens one habit with its history', async () => {
  const server = twoHabits();
  server.entry('water', '2026-06-10', 1500, {
    occurred_at: '2026-06-10T01:05:00+00:00',
    note: 'After running',
  });
  server.entry('water', '2026-06-08', 250, { user_id: OTHER });
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-open-water'));
  expect(await screen.findByText('1,500 of 2,000 ml today')).toBeTruthy();
  expect(screen.getByText('62.5%')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('habit-detail-tabs-entries'));
  // The exact number, at the time of day where the person is.
  expect(screen.getByText('1,500 ml')).toBeTruthy();
  expect(screen.getByText('Jun 10, 2026, 08:05')).toBeTruthy();
  expect(screen.getByText('After running')).toBeTruthy();
  expect(screen.getByText('Someone else')).toBeTruthy();
});

test('a failed load offers to try again and is not an empty list', async () => {
  const server = twoHabits();
  server.rule = () => ({ status: 503, body: '' });
  await render(page(server));
  expect(
    await screen.findByText(
      'Tuturuuu is not available right now. Try again soon.'
    )
  ).toBeTruthy();
  expect(screen.queryByText('No habit trackers yet')).toBeNull();
  server.rule = null;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('Water')).toBeTruthy();
});

test('a failed load over an empty list does not say that it is empty', async () => {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const server = new HabitsServer();
  await render(page(server));
  await screen.findByText('No habit trackers yet');
  server.rule = () => ({ status: 503, body: '' });
  await act(async () =>
    calls.slice(earlier).forEach(([, listener]) => {
      listener('background');
      listener('active');
    })
  );
  expect(await screen.findByText(/not available right now/)).toBeTruthy();
  expect(screen.queryByText('No habit trackers yet')).toBeNull();
  server.rule = null;
  await fireEvent.press(screen.getByText('Retry'));
  expect(await screen.findByText('No habit trackers yet')).toBeTruthy();
});

test('each other state has its own words', async () => {
  const empty = new HabitsServer();
  await render(page(empty));
  expect(await screen.findByText('No habit trackers yet')).toBeTruthy();

  const off = new HabitsServer();
  off.enabled = false;
  await render(page(off));
  expect(
    await screen.findByText('Habits are not turned on for this workspace')
  ).toBeTruthy();

  const offline = new HabitsServer();
  offline.rule = () => {
    throw new Error('no network');
  };
  await render(page(offline));
  expect(await screen.findByText('You are offline')).toBeTruthy();

  const denied = new HabitsServer();
  denied.rule = () => json({ error: 'Workspace access denied' }, 403);
  await render(page(denied));
  expect(await screen.findByText('No permission')).toBeTruthy();
});

test('logs an amount and shows it once it is saved', async () => {
  const server = twoHabits();
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-log-water'));
  await fireEvent.changeText(
    await screen.findByTestId('habit-entry-sheet-primary-input'),
    '500'
  );
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 400);
  await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
  expect(await screen.findByText(/^Not saved\./)).toBeTruthy();
  // What was typed is still there.
  expect(
    screen.getByTestId('habit-entry-sheet-primary-input').props.value
  ).toBe('500');
  server.rule = null;
  await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
  expect(await screen.findByText('500 ml / 2 L')).toBeTruthy();
});

test('shows the entry from elsewhere before it is replaced', async () => {
  const server = new HabitsServer();
  server.habit('weight', { tracking_mode: 'daily_summary' });
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-log-weight'));
  await fireEvent.changeText(
    await screen.findByTestId('habit-entry-sheet-primary-input'),
    '71'
  );
  server.entry('weight', '2026-06-10', 70, { note: 'From the tablet' });
  await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
  expect(await screen.findByText(/From the tablet/)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('habit-entry-conflict-replace'));
  await showDone();
  expect(screen.getByText('71')).toBeTruthy();
});

test('marks a habit as done with one tap', async () => {
  const server = twoHabits();
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-check-read'));
  expect(await screen.findByLabelText('Mark Reading as not done')).toBeTruthy();
  expect(screen.getByText('1 of 2 done today')).toBeTruthy();
  await showDone();
  // Another tap takes it back.
  await fireEvent.press(screen.getByTestId('habit-check-read'));
  expect(await screen.findByText('0 of 2 done today')).toBeTruthy();
  expect(server.entries).toHaveLength(0);
});

test("changes and deletes only the person's own entries", async () => {
  const server = twoHabits();
  const mine = server.entry('water', '2026-06-10', 1500);
  const theirs = server.entry('water', '2026-06-10', 250, { user_id: OTHER });
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-open-water'));
  await fireEvent.press(await screen.findByTestId('habit-detail-tabs-entries'));
  expect(screen.queryByTestId(`habit-entry-edit-${theirs.id}`)).toBeNull();
  expect(screen.queryByTestId(`habit-entry-delete-${theirs.id}`)).toBeNull();

  await fireEvent.press(screen.getByTestId(`habit-entry-edit-${mine.id}`));
  await fireEvent.changeText(
    await screen.findByTestId('habit-entry-sheet-primary-input'),
    '900'
  );
  await fireEvent.press(screen.getByTestId('habit-entry-sheet-save'));
  expect(await screen.findByText('900 of 2,000 ml today')).toBeTruthy();
  expect(server.entries).toHaveLength(2);
});

test('an entry just after midnight counts at once, with its streak', async () => {
  const server = twoHabits();
  server.entry('read', '2026-06-10', true);
  // 00:30 on 11 June for the person, still 10 June by UTC.
  server.now = new Date('2026-06-10T17:30:00Z');
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-check-read'));
  await showDone();
  expect(screen.getByText('Done')).toBeTruthy();
  expect(await screen.findByText(/2 days in a row/)).toBeTruthy();

  await fireEvent.press(screen.getByTestId('habit-open-read'));
  await fireEvent.press(
    await screen.findByTestId('habit-detail-tabs-leaderboard')
  );
  expect(screen.getByText('#1 Someone else')).toBeTruthy();
  expect(screen.getByText('77')).toBeTruthy();
  expect(screen.getByText('4 days')).toBeTruthy();
});

test('a phone with a wrong date is told to check it', async () => {
  const server = twoHabits();
  const { now } = server;
  const right = server.access();
  const wrong = () => ({
    now: new Date(now.getTime() + 5 * 864e5),
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  await render(
    <ThemeProvider mode="light" reducedMotion>
      <HabitsFeature
        workspace={workspace}
        api={right}
        locale="en"
        clock={wrong}
      />
    </ThemeProvider>
  );
  expect(
    await screen.findByText(/Check that the date on this phone is right/)
  ).toBeTruthy();
});

test.each(['someone@example.test', 'someone\uFF20example.test'])(
  "never shows a member's email address: %s",
  async (email) => {
    const server = twoHabits();
    server.otherName = email;
    server.entry('water', '2026-06-10', 250, { user_id: OTHER });
    await render(page(server));
    await fireEvent.press(await screen.findByTestId('habit-open-water'));
    await fireEvent.press(
      await screen.findByTestId('habit-detail-tabs-entries')
    );
    expect(screen.getByText('Unnamed person')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('habit-detail-tabs-leaderboard'));
    expect(screen.getByText('#1 Unnamed person')).toBeTruthy();
    expect(screen.queryByText(/@/)).toBeNull();
  }
);

test('creates a habit from a template', async () => {
  const server = new HabitsServer();
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habits-create'));
  await fireEvent.press(
    await screen.findByTestId('habit-template-chooser-item-water')
  );
  // Going back shows the templates again.
  await fireEvent.press(await screen.findByLabelText('Back'));
  await fireEvent.press(
    await screen.findByTestId('habit-template-chooser-item-water')
  );
  await fireEvent.changeText(
    await screen.findByTestId('habit-form-name'),
    'Tea'
  );
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 429);
  await fireEvent.press(screen.getByTestId('habit-form-save'));
  expect(
    await screen.findByText(/^Not saved\. Too many requests/)
  ).toBeTruthy();
  expect(screen.getByTestId('habit-form-name').props.value).toBe('Tea');
  server.rule = null;
  await fireEvent.press(screen.getByTestId('habit-form-save'));
  expect(await screen.findByText('Tea')).toBeTruthy();
  expect(screen.getByText('0 / 8 glasses')).toBeTruthy();
});

test.each([
  ['en', false, true, 'Changes apply to everyone in this workspace.'],
  ['vi', false, true, 'Thay đổi áp dụng cho mọi người'],
  ['en', true, false, 'Changes apply to everyone'],
] as const)(
  'editing says whom it changes (%s, personal: %s)',
  async (locale, personal, said, words) => {
    await render(page(twoHabits(), locale, personal));
    await fireEvent.press(await screen.findByTestId('habit-open-water'));
    await fireEvent.press(await screen.findByTestId('habit-detail-edit'));
    await screen.findByTestId('habit-form-name');
    expect(screen.queryByText(words, { exact: false }) !== null).toBe(said);
  }
);

test('changes and archives a habit', async () => {
  const server = twoHabits();
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habit-open-water'));
  await fireEvent.press(await screen.findByTestId('habit-detail-edit'));
  await fireEvent.changeText(
    await screen.findByTestId('habit-form-target'),
    '1500'
  );
  Object.assign(server.trackers[0] ?? {}, { description: 'From the tablet' });
  await fireEvent.press(screen.getByTestId('habit-form-save'));
  expect(await screen.findByText(/From the tablet/)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('habit-form-conflict-replace'));
  expect(await screen.findByText('0 of 1,500 ml today')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('habit-detail-archive'));
  expect(
    screen.getByText(/for everyone in this workspace.*You can restore it/)
  ).toBeTruthy();
  await fireEvent.press(
    within(screen.getByTestId('habit-detail-archive-dialog')).getByText(
      en.habitsArchiveTrackerAction
    )
  );
  expect(await screen.findByText('Reading')).toBeTruthy();
  expect(screen.queryByText('Water')).toBeNull();
});

test('one tap adds an amount, and says what is not sent yet', async () => {
  const server = twoHabits();
  const water = server.trackers.find(({ id }) => id === 'water');
  if (water) water.quick_add_values = [250, 500];
  await render(page(server));
  const add = await screen.findByTestId('habit-add-water');
  expect(add).toHaveProp('accessibilityLabel', 'Add 250 ml to Water');
  // A habit that is done or not done has no amounts.
  expect(screen.queryByTestId('habit-add-read')).toBeNull();

  server.rule = () => {
    throw new Error('no network');
  };
  await fireEvent.press(add);
  expect(await screen.findByText('250 ml / 2 L')).toBeTruthy();
  expect(
    await screen.findByText('1 entry is saved on this phone, not sent yet')
  ).toBeTruthy();
  expect(server.entries).toHaveLength(0);

  server.rule = null;
  await fireEvent(screen.getByTestId('habit-open-water'), 'longPress');
  await fireEvent.press(screen.getByTestId('habits-amount-500'));
  expect(await screen.findByText('750 ml / 2 L')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText(/not sent yet/)).toBeNull());
  expect(server.entries.map(({ values }) => values.value)).toEqual([250, 500]);
});

test('what waits can be shown and deleted', async () => {
  const server = twoHabits();
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 500);
  const entries = new KeptEntries(server.phone).for(ME, WS);
  await entries.add({
    key: 'kept-1',
    habitId: 'water',
    content: {
      entryDate: '2026-06-10',
      values: { value: 300 },
      note: null,
      tags: [],
    },
    loggedAt: '2026-06-10T05:00:00.000Z',
  });
  await render(page(server));
  await fireEvent.press(await screen.findByText('Show'));
  expect(screen.getByText('Jun 10, 2026 · 300 ml')).toBeTruthy();
  // It was sent without an answer, so the server may have it.
  await fireEvent.press(screen.getByTestId('habits-drop-kept-1'));
  const dialog = () => within(screen.getByTestId('habits-drop-dialog'));
  expect(dialog().getByText('Delete it from the server too?')).toBeTruthy();
  await fireEvent.press(dialog().getByText('Delete everywhere'));
  // Until the server has answered there is nothing more to delete.
  expect(
    await screen.findByText(/^Taken back on this phone\. The server may/)
  ).toBeTruthy();
  expect(screen.queryByTestId('habits-drop-kept-1')).toBeNull();
  expect(server.phone.value).not.toBeNull();
});

test('an entry sent while the question is open is asked about again', async () => {
  const server = twoHabits();
  const entries = new KeptEntries(server.phone).for(ME, WS);
  await entries.add({
    key: 'kept-1',
    habitId: 'water',
    content: {
      entryDate: '2026-06-10',
      values: { value: 300 },
      note: null,
      tags: [],
    },
    loggedAt: '2026-06-10T05:00:00.000Z',
  });
  await entries.stop({ key: 'kept-1', undone: false }, 'refused');
  await render(page(server));
  await fireEvent.press(await screen.findByTestId('habits-drop-kept-1'));
  const dialog = () => within(screen.getByTestId('habits-drop-dialog'));
  expect(dialog().getByText(/deleted from this phone only/)).toBeTruthy();
  const all = JSON.parse(server.phone.value ?? '');
  const row = all.accounts[ME];
  row.entries[0].sent = [row.entries[0].content];
  server.phone.value = JSON.stringify(all);
  await fireEvent.press(dialog().getByText('Delete'));
  expect(
    await screen.findByText('Delete it from the server too?')
  ).toBeTruthy();
  expect(server.phone.value).not.toBeNull();
  expect(server.writes).toEqual([]);
  await fireEvent.press(dialog().getByText('Delete everywhere'));
  await waitFor(() => expect(server.phone.value).toBeNull());
});

test('an entry that cannot be sent is deleted only after a question', async () => {
  const server = twoHabits();
  const entries = new KeptEntries(server.phone).for(ME, WS);
  await entries.add({
    key: 'kept-1',
    habitId: 'water',
    content: {
      entryDate: '2026-06-09',
      values: { value: 300 },
      note: null,
      tags: [],
    },
    loggedAt: '2026-06-09T05:00:00.000Z',
  });
  await entries.stop({ key: 'kept-1', undone: false }, 'refused');
  await render(page(server));
  expect(await screen.findByText('Jun 9, 2026 · 300 ml')).toBeTruthy();
  expect(
    screen.getByText('The server did not accept this entry.')
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('habits-drop-kept-1'));
  expect(server.phone.value).not.toBeNull();
  await fireEvent.press(
    within(screen.getByTestId('habits-drop-dialog')).getByText('Delete')
  );
  await waitFor(() => expect(server.phone.value).toBeNull());
  expect(server.writes).toHaveLength(0);
});

test.each([
  ['en', /everyone in this workspace can see/i],
  ['vi', /mọi người trong không gian làm việc này đều xem được/i],
] as const)(
  'a shared workspace says who sees an entry before it is logged (%s)',
  async (locale, words) => {
    await render(page(twoHabits(), locale));
    await screen.findByText('Water');
    // One tap logs from the list.
    expect(screen.getByText(words)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('habit-log-water'));
    await screen.findByTestId('habit-entry-sheet-save');
    expect(screen.getByText(words)).toBeTruthy();
  }
);

test('a shared workspace says who sees a habit before it is created', async () => {
  await render(page(new HabitsServer()));
  await fireEvent.press(await screen.findByTestId('habits-create'));
  await fireEvent.press(
    await screen.findByTestId('habit-template-chooser-item-water')
  );
  await screen.findByTestId('habit-form-save');
  expect(screen.getByText(/can change or archive the habit/)).toBeTruthy();
});

test('a personal workspace says nothing about other people', async () => {
  await render(page(twoHabits(), 'en', true));
  await fireEvent.press(await screen.findByTestId('habit-log-water'));
  await screen.findByTestId('habit-entry-sheet-save');
  expect(screen.queryByText(/everyone in this workspace/i)).toBeNull();
  await fireEvent.press(screen.getByLabelText('Back'));
  await screen.findByTestId('habit-log-water');
  expect(screen.queryByText(/everyone in this workspace/i)).toBeNull();
});
