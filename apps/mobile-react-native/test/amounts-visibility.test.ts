import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  hideAmounts,
  hideAmountsInBackground,
  useAmounts,
} from '../src/state/amounts-visibility';
import { AppSession } from '../src/state/app-session';
import { apiFor, FakeAuth, tasksFor, twoWorkspaces } from './fakes';

const person = { id: 'user-1', email: 'p@example.test' };

test.each<[string, (session: AppSession, auth: FakeAuth) => unknown]>([
  ['signing out', (session) => session.signOut()],
  ['a session that ended', (session) => session.expire()],
  ['signing out elsewhere', (_, auth) => auth.emit(null)],
])('%s hides amounts again for the same person', async (_, leave) => {
  const auth = new FakeAuth(person);
  const session = new AppSession(
    auth,
    apiFor(twoWorkspaces()),
    tasksFor(twoWorkspaces())
  );
  await session.start();
  const { result } = await renderHook(() => useAmounts(person.id));
  expect(result.current.showAmounts).toBe(false);
  await act(async () => result.current.toggleAmounts());
  expect(result.current.showAmounts).toBe(true);
  await act(async () => void (await leave(session, auth)));
  expect(session.getSnapshot().user).toBeNull();
  await act(async () => auth.emit(person));
  expect(session.getSnapshot().user?.id).toBe(person.id);
  expect(result.current.showAmounts).toBe(false);
});

test('the background hides amounts, a system question does not', async () => {
  hideAmounts();
  hideAmountsInBackground();
  const [, become] = jest.mocked(AppState.addEventListener).mock.lastCall!;
  const { result } = await renderHook(() => useAmounts(person.id));
  await act(async () => result.current.toggleAmounts());
  await act(async () => become('inactive'));
  await act(async () => become('active'));
  expect(result.current.showAmounts).toBe(true);
  await act(async () => become('background'));
  expect(result.current.showAmounts).toBe(false);
  await act(async () => become('active'));
  expect(result.current.showAmounts).toBe(false);
});
