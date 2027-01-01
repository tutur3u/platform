import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { SignInHoldContext } from '../src/connected/shell/signInHold';
import {
  RELOAD_EVERY_MS,
  type ReloadOptions,
  useReload,
} from '../src/connected/shell/useReload';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

async function start(options?: ReloadOptions) {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const finish: (() => void)[] = [];
  const load = jest.fn(
    () => new Promise<void>((resolve) => finish.push(resolve))
  );
  const hook = await renderHook(
    (props: ReloadOptions | undefined) => useReload(load, props),
    { initialProps: options }
  );
  return {
    ...hook,
    load,
    done: () => act(async () => finish.splice(0).forEach((end) => end())),
    become: (state: 'active' | 'background' | 'inactive') =>
      act(async () =>
        calls.slice(earlier).forEach(([, listener]) => listener(state))
      ),
    wait: (ms: number) => act(async () => void jest.advanceTimersByTime(ms)),
  };
}

test('loads on opening, on return and once a minute in front', async () => {
  const { load, done, become, wait } = await start();
  expect(load).toHaveBeenCalledTimes(1);
  await done();
  await wait(RELOAD_EVERY_MS - 1);
  expect(load).toHaveBeenCalledTimes(1);
  await wait(1);
  expect(load).toHaveBeenCalledTimes(2);
  await done();
  await become('background');
  await wait(RELOAD_EVERY_MS * 5);
  expect(load).toHaveBeenCalledTimes(2);
  await become('active');
  expect(load).toHaveBeenCalledTimes(3);
});

test('what costs a lot loads only on a return after it got old', async () => {
  let fresh = true;
  const { load, done, become, wait } = await start({
    onlyOnReturn: true,
    fresh: () => fresh,
  });
  expect(load).toHaveBeenCalledTimes(1);
  await done();
  await wait(RELOAD_EVERY_MS * 5);
  await become('background');
  await become('active');
  expect(load).toHaveBeenCalledTimes(1);
  fresh = false;
  await become('background');
  await become('active');
  expect(load).toHaveBeenCalledTimes(2);
});

test('two loads never run at once, and a pull waits for the running one', async () => {
  const { load, result, done, become, wait } = await start();
  await become('background');
  await become('active');
  await wait(RELOAD_EVERY_MS * 2);
  await act(async () => result.current.refresh());
  expect(load).toHaveBeenCalledTimes(1);
  expect(result.current.refreshing).toBe(true);
  await done();
  expect(result.current.refreshing).toBe(false);
});

test('a moment behind a system panel is no return', async () => {
  const { load, done, become, wait } = await start();
  await done();
  await become('inactive');
  await become('active');
  expect(load).toHaveBeenCalledTimes(1);
  await wait(RELOAD_EVERY_MS);
  expect(load).toHaveBeenCalledTimes(2);
});

test('a screen that opens in the background waits for the front', async () => {
  // A function in React Native's own mock, which Jest does not replace.
  const app = AppState as { currentState: unknown };
  const before = app.currentState;
  app.currentState = 'background';
  try {
    const { load, become, wait } = await start();
    await wait(RELOAD_EVERY_MS * 2);
    expect(load).not.toHaveBeenCalled();
    await become('active');
    expect(load).toHaveBeenCalledTimes(1);
  } finally {
    app.currentState = before;
  }
});

test('only a pull shows that it loads', async () => {
  const { result, done } = await start();
  expect(result.current.refreshing).toBe(false);
  await done();
  await act(async () => result.current.refresh());
  expect(result.current.refreshing).toBe(true);
});

test('waits while paused, and stops when the screen closes', async () => {
  const { load, done, rerender, unmount, wait } = await start();
  await done();
  await rerender({ paused: true });
  await wait(RELOAD_EVERY_MS);
  expect(load).toHaveBeenCalledTimes(1);
  await rerender({ paused: false });
  await wait(RELOAD_EVERY_MS);
  expect(load).toHaveBeenCalledTimes(2);
  await unmount();
  await wait(RELOAD_EVERY_MS * 3);
  expect(load).toHaveBeenCalledTimes(2);
});

test('after a refused session a screen loads once when it opens', async () => {
  const { calls } = jest.mocked(AppState.addEventListener).mock;
  const earlier = calls.length;
  const load = jest.fn(async () => {});
  await renderHook(() => useReload(load), {
    wrapper: ({ children }) => (
      <SignInHoldContext
        value={{ refused: true, holdSignIn: () => () => undefined }}
      >
        {children}
      </SignInHoldContext>
    ),
  });
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => void jest.advanceTimersByTime(RELOAD_EVERY_MS * 2));
  await act(async () =>
    calls.slice(earlier).forEach(([, listener]) => {
      listener('background');
      listener('active');
    })
  );
  expect(load).toHaveBeenCalledTimes(1);
});
