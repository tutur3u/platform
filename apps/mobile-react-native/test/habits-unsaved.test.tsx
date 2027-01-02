// Typed text in the forms of habits, when the session ends.
// Synthetic fixtures only. No real people, accounts or habits.
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { HabitsFeature } from '../src/connected/habits/HabitsFeature';
import { SignInHoldContext } from '../src/connected/shell/signInHold';
import { parseWorkspace } from '../src/logic/workspace';
import { ThemeProvider } from '../src/ui';
import { json, workspaceJson } from './fakes';
import { HabitsServer, WS } from './habits-server';

const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const type = async (id: string, text: string) =>
  fireEvent.changeText(await screen.findByTestId(id), text);

async function open() {
  const server = new HabitsServer();
  server.habit('water');
  server.habit('gym', { composer_mode: 'workout_session' });
  server.habit('weight', {
    tracking_mode: 'daily_summary',
    aggregation_strategy: 'max',
  });
  const holders = new Set<object>();
  const hold = {
    refused: false,
    holdSignIn: () => {
      const holder = {};
      holders.add(holder);
      return () => void holders.delete(holder);
    },
  };
  const clock = () => ({ now: server.now, timeZone: 'Asia/Ho_Chi_Minh' });
  await render(
    <SignInHoldContext value={hold}>
      <ThemeProvider mode="light" reducedMotion>
        <HabitsFeature
          workspace={{ ...parseWorkspace(workspaceJson(WS)), personal: false }}
          api={server.access()}
          locale="en"
          clock={clock}
        />
      </ThemeProvider>
    </SignInHoldContext>
  );
  return { server, holders };
}

const forms: Record<string, [open: () => Promise<void>, input: string]> = {
  'an entry': [
    () => press('habit-log-water'),
    'habit-entry-sheet-primary-input',
  ],
  'a workout': [
    () => press('habit-log-gym'),
    'habit-workout-blocks-editor-note',
  ],
  'a habit': [
    async () => {
      await press('habit-open-water');
      await press('habit-detail-edit');
    },
    'habit-form-name',
  ],
  'a new habit': [
    async () => {
      await press('habits-create');
      await press('habit-template-chooser-item-water');
    },
    'habit-form-name',
  ],
};

test.each(Object.keys(forms))(
  'the form of %s holds the sign-in only while something is typed',
  async (name) => {
    const [show, input] = forms[name] ?? [];
    const { holders } = await open();
    await show?.();
    const before = String(
      (await screen.findByTestId(input ?? '')).props.value ?? ''
    );
    expect(holders.size).toBe(0);
    await type(input ?? '', '42');
    expect(holders.size).toBe(1);
    await type(input ?? '', before);
    expect(holders.size).toBe(0);

    // Leaving and dropping the text lets go as well.
    await type(input ?? '', '42');
    await fireEvent.press(screen.getByLabelText('Back'));
    await fireEvent.press(screen.getByText('Discard'));
    expect(screen.queryByTestId(input ?? '')).toBeNull();
    expect(holders.size).toBe(0);
  }
);

test('a refused save says that the session ended, and still holds', async () => {
  const { server, holders } = await open();
  await press('habit-log-water');
  await type('habit-entry-sheet-primary-input', '42');
  server.rule = ({ method }, next) =>
    method === 'GET' ? next() : json({}, 401);
  await press('habit-entry-sheet-save');
  expect(await screen.findByText(/^Not saved\./)).toBeOnTheScreen();
  expect(server.sessionEnded).toHaveBeenCalled();
  expect(holders.size).toBe(1);
  expect(
    screen.getByTestId('habit-entry-sheet-primary-input').props.value
  ).toBe('42');
});

test('a question says when only the page has what was typed', async () => {
  const { server } = await open();
  await press('habit-log-weight');
  await type('habit-entry-sheet-primary-input', '70');
  server.entry('weight', '2026-06-10', 71, {
    occurred_at: '2026-06-10T04:00:00Z',
  });
  server.phone.broken = true;
  await press('habit-entry-sheet-save');
  expect(await screen.findByTestId('habit-entry-not-kept')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Keep editing'));
  expect(
    screen.getByTestId('habit-entry-sheet-primary-input').props.value
  ).toBe('70');
  expect(server.writes).toEqual([]);
});

test('another question follows when the other entry goes meanwhile', async () => {
  const { server } = await open();
  await press('habit-log-weight');
  await type('habit-entry-sheet-primary-input', '70');
  server.rule = ({ path }, next) => {
    if (path.endsWith('/if-absent') && server.entries.length === 0) {
      server.entry('weight', '2026-06-10', 71, {
        occurred_at: '2026-06-10T04:00:00Z',
      });
    }
    return next();
  };
  await press('habit-entry-sheet-save');
  await screen.findByTestId('habit-entry-conflict-replace');
  await fireEvent.press(screen.getByText('Keep editing'));
  await fireEvent.press(screen.getByLabelText('Back'));
  await fireEvent.press(screen.getByText('Discard'));

  await fireEvent.press(await screen.findByTestId(/^habits-review-/));
  server.rule = ({ path }, next) => {
    const answer = next();
    if (path.endsWith('/settle')) server.entries = [];
    return answer;
  };
  await press('habit-entry-conflict-replace');
  expect(await screen.findByText('Add this entry?')).toBeOnTheScreen();
  expect(server.entries).toEqual([]);
  server.rule = null;
  await press('habit-entry-conflict-replace');
  await waitFor(() =>
    expect(server.entries).toMatchObject([{ values: { value: 70 } }])
  );
  await waitFor(() => expect(server.phone.value).toBeNull());
});
