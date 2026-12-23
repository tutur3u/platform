import type { Identity } from '@tuturuuu/multiplayer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
  central: vi.fn(),
  colab: vi.fn(),
  toast: vi.fn(),
  loading: vi.fn(),
  reload: vi.fn(),
  open: vi.fn(),
  listen: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  logoutCurrentWebAccountWithInternalApi: calls.central,
}));
vi.mock('@tuturuuu/internal-api/colab', () => ({ colabRequest: calls.colab }));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    error: calls.toast,
    loading: calls.loading,
  },
}));

import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';

let logout: typeof import('./logout').logout;
let logoutAndLeave: typeof import('./logout').logoutAndLeave;

const person = (email: string | null): Identity => ({
  id: 'synthetic',
  name: 'Synthetic',
  email,
  expires: 1,
});

beforeEach(async () => {
  calls.central.mockReset().mockResolvedValue({ success: true });
  calls.colab.mockReset().mockResolvedValue({ ok: true });
  calls.toast.mockReset();
  calls.loading.mockReset();
  calls.reload.mockReset();
  calls.open.mockReset();
  calls.listen.mockReset();
  vi.stubGlobal('location', { assign: calls.open, reload: calls.reload });
  vi.stubGlobal('addEventListener', calls.listen);
  // The module remembers what this page has logged out.
  vi.resetModules();
  ({ logout, logoutAndLeave } = await import('./logout'));
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['an account', { identity: person('synthetic@example.test') }],
  ['no answer about the session', undefined],
])('ends the central session too with %s', async (_, session) => {
  expect(await logout(session)).toBe('https://tuturuuu.com/logout?from=Colab');
  expect(calls.central).toHaveBeenCalledExactlyOnceWith({
    baseUrl: 'https://tuturuuu.com',
    signal: expect.any(AbortSignal),
  });
  expect(calls.colab).toHaveBeenCalledExactlyOnceWith(
    '/logout',
    {},
    { signal: expect.any(AbortSignal) }
  );
});

it('still ends the Colab session when the central request fails', async () => {
  calls.central.mockRejectedValue(new Error('synthetic'));
  expect(await logout(undefined)).toBe(
    'https://tuturuuu.com/logout?from=Colab'
  );
  expect(calls.colab).toHaveBeenCalledOnce();
});

it('waits for the central request, but only up to its time limit', async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  timeout.mockReturnValue(limit.signal);
  calls.central.mockImplementation(
    ({ signal }: { signal?: AbortSignal }) =>
      new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason));
      })
  );
  const next = logout(undefined);
  await new Promise((resolve) => setTimeout(resolve));
  expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  expect(calls.colab).not.toHaveBeenCalled();

  limit.abort(new DOMException('synthetic', 'TimeoutError'));
  expect(await next).toBe('https://tuturuuu.com/logout?from=Colab');
  expect(calls.colab).toHaveBeenCalledExactlyOnceWith(
    '/logout',
    {},
    { signal: expect.any(AbortSignal) }
  );
  timeout.mockRestore();
});

it.each([
  ['a guest', { identity: person(null) }],
  ['a visitor', { identity: null }],
])('ends only the Colab session of %s', async (_, session) => {
  expect(await logout(session)).toBe('/');
  expect(calls.central).not.toHaveBeenCalled();
  expect(calls.colab).toHaveBeenCalledOnce();
});

it('opens the next page without a message when log out works', async () => {
  await logoutAndLeave({ identity: person(null) }, en);
  expect(calls.open).toHaveBeenCalledExactlyOnceWith('/');
  expect(calls.toast).not.toHaveBeenCalled();
});

it.each([
  ['English', en],
  ['Vietnamese', vietnamese],
])('says in %s that log out failed and can try again', async (_, copy) => {
  const session = { identity: person('synthetic@example.test') };
  calls.colab.mockRejectedValue(new Error('synthetic'));
  await logoutAndLeave(session, copy);
  expect(calls.open).not.toHaveBeenCalled();
  expect(calls.toast).toHaveBeenCalledExactlyOnceWith(
    copy.logoutFailed,
    expect.objectContaining({
      action: expect.objectContaining({ label: copy.retry }),
    })
  );

  calls.toast.mock.calls[0]?.[1].action.onClick(new Event('click'));
  await vi.waitFor(() => expect(calls.toast).toHaveBeenCalledTimes(2));
  expect(calls.open).not.toHaveBeenCalled();

  calls.colab.mockResolvedValue({ ok: true });
  calls.toast.mock.calls[1]?.[1].action.onClick(new Event('click'));
  await vi.waitFor(() =>
    expect(calls.open).toHaveBeenCalledExactlyOnceWith(
      'https://tuturuuu.com/logout?from=Colab'
    )
  );
  // Asking again would log out the next account stored in the browser.
  expect(calls.central).toHaveBeenCalledOnce();
  expect(calls.colab).toHaveBeenCalledTimes(3);
  expect(calls.toast).toHaveBeenCalledTimes(2);
});

it('says that log out failed when Colab does not answer in time', async () => {
  const limit = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  timeout.mockReturnValue(limit.signal);
  calls.colab.mockImplementation(
    (_path, _body, { signal }: { signal: AbortSignal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      })
  );
  const leaving = logoutAndLeave({ identity: person(null) }, en);
  expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  expect(calls.toast).not.toHaveBeenCalled();
  limit.abort(new DOMException('synthetic', 'TimeoutError'));
  await leaving;
  expect(calls.toast).toHaveBeenCalledOnce();
  expect(calls.open).not.toHaveBeenCalled();
  timeout.mockRestore();
});

it('reloads the page when the Back button restores it', async () => {
  await logoutAndLeave({ identity: person(null) }, en);
  expect(calls.listen).toHaveBeenCalledExactlyOnceWith(
    'pageshow',
    expect.any(Function)
  );
  const shown = calls.listen.mock.calls[0]?.[1];
  shown({ persisted: false });
  expect(calls.reload).not.toHaveBeenCalled();
  shown({ persisted: true });
  expect(calls.reload).toHaveBeenCalledOnce();
});

describe('pressing log out again', () => {
  const account = (id: string) => ({
    identity: { ...person('synthetic@example.test'), id },
  });

  it('does nothing while log out runs, and shows that it runs', async () => {
    let answer: (value: unknown) => void = () => undefined;
    calls.central.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    const first = logoutAndLeave(account('first'), en);
    await logoutAndLeave(account('first'), en);
    expect(calls.loading).toHaveBeenCalledExactlyOnceWith(
      en.loggingOut,
      expect.anything()
    );
    answer({ success: true });
    await first;
    // Still nothing new after the answer, until the next page opens.
    await logoutAndLeave(account('first'), en);
    expect(calls.central).toHaveBeenCalledOnce();
    expect(calls.colab).toHaveBeenCalledOnce();
    expect(calls.open).toHaveBeenCalledOnce();
    expect(calls.loading).toHaveBeenCalledOnce();
  });

  it.each([
    ['the same account', account('first'), account('first')],
    ['no session answer at first', undefined, account('first')],
    ['no session answer later', account('first'), undefined],
  ])('leaves the next stored account alone with %s', async (_, one, two) => {
    calls.colab.mockRejectedValueOnce(new Error('synthetic'));
    await logoutAndLeave(one, en);
    await logoutAndLeave(two, en);
    expect(calls.central).toHaveBeenCalledOnce();
    expect(calls.colab).toHaveBeenCalledTimes(2);
    expect(calls.open).toHaveBeenCalledExactlyOnceWith(
      'https://tuturuuu.com/logout?from=Colab'
    );
  });

  it('ends the central session of another account that Colab has moved on to', async () => {
    calls.colab.mockRejectedValueOnce(new Error('synthetic'));
    await logoutAndLeave(account('first'), en);
    await logoutAndLeave(account('second'), en);
    expect(calls.central).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['failed', () => Promise.reject(new Error('synthetic'))],
    ['did not succeed', () => Promise.resolve({ success: false })],
  ])('asks the central service again when it %s', async (_, reply) => {
    calls.central.mockImplementationOnce(reply);
    calls.colab.mockRejectedValueOnce(new Error('synthetic'));
    await logoutAndLeave(account('first'), en);
    await logoutAndLeave(account('first'), en);
    expect(calls.central).toHaveBeenCalledTimes(2);
  });
});
