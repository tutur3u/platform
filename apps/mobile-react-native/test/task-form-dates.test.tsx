// The start and the due date of a task in its form, with their exact times.
// Synthetic fixtures only. No real people, accounts or tasks.
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { FakeAuth, renderApp } from './fakes';
import { ME, type ServerTask, TasksServer } from './tasks-server';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const chooseDay = (day: number) =>
  press(`month-strip-day-2026-03-${String(day).padStart(2, '0')}`);
const save = async () => {
  await press('task-form-save');
  await waitFor(() =>
    expect(screen.queryByTestId('task-form-save')).toBeNull()
  );
};
const shows = (id: string, text: RegExp) =>
  expect(within(screen.getByTestId(id)).getByText(text)).toBeOnTheScreen();
// In the past, so that My Tasks always lists the task.
const march = (day: number, ...time: number[]) =>
  new Date(2026, 2, day, ...time).toISOString();

async function edit(extra: Partial<ServerTask>) {
  const server = new TasksServer();
  const task = server.add('t-1', { name: 'Plan', ...extra });
  const auth = new FakeAuth({ id: ME, email: 'p@example.test' });
  await renderApp({ auth, backend: server });
  await fireEvent.press(await screen.findByTestId('my-task-card-t-1'));
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
  return { server, task };
}
const bodies = (server: TasksServer) => server.writes.map(({ body }) => body);

const timed = {
  start_date: march(10, 9, 15),
  end_date: march(12, 14, 30),
};

test('both dates are shown with their times', async () => {
  await edit(timed);
  shows('task-form-start-date', /Mar 10, 2026.*9:15/);
  shows('task-form-end-date', /Mar 12, 2026.*2:30/);
});

test('days without a time show none', async () => {
  await edit({
    start_date: march(10),
    end_date: march(12, 23, 59, 59, 999),
  });
  shows('task-form-start-date', /^Mar 10, 2026$/);
  shows('task-form-end-date', /^Mar 12, 2026$/);
});

test('another due day keeps the time and the start', async () => {
  const { server } = await edit(timed);
  await press('task-form-end-date');
  await chooseDay(18);
  shows('task-form-end-date', /Mar 18, 2026.*2:30/);
  await save();
  expect(bodies(server)).toEqual([{ end_date: march(18, 14, 30) }]);
});

test('a due day before the start is pointed out and moves nothing', async () => {
  const { server, task } = await edit(timed);
  expect(screen.queryByTestId('task-form-date-notice')).toBeNull();
  await press('task-form-end-date');
  await chooseDay(8);
  expect(screen.getByTestId('task-form-date-notice')).toBeOnTheScreen();
  await save();
  expect(bodies(server)).toEqual([{ end_date: march(8, 14, 30) }]);
  expect(task.start_date).toBe(timed.start_date);
});

test('the start can be changed and removed on its own', async () => {
  const { server } = await edit(timed);
  await press('task-form-start-date');
  await chooseDay(11);
  await save();
  await fireEvent.press(await screen.findByTestId('task-detail-edit'));
  await screen.findByTestId('task-form-title');
  await press('task-form-start-date-clear');
  await save();
  expect(bodies(server)).toEqual([
    { start_date: march(11, 9, 15) },
    { start_date: null },
  ]);
});

test('the same day chosen again changes nothing', async () => {
  const { server } = await edit(timed);
  await press('task-form-end-date');
  await chooseDay(12);
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(screen.queryByText('Discard changes?')).toBeNull();
  expect(bodies(server)).toEqual([]);
});
