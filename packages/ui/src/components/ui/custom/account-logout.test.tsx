import { act, fireEvent, render, screen } from '@testing-library/react';
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../dropdown-menu';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  switchTo: vi.fn(),
  loading: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  listWebAccountsWithInternalApi: mocks.list,
  switchWebAccountWithInternalApi: mocks.switchTo,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { loading: mocks.loading, error: mocks.error },
}));

const copy = { running: 'running', failed: 'failed', retry: 'retry' };
const assign = vi.fn();
const reload = vi.fn();
const logout = vi.fn<() => Promise<void>>();
let runAccountLogout: typeof import('./account-logout.js').runAccountLogout;

const press = (accountId: string | null = 'first') =>
  runAccountLogout({ accountId, logout, copy });
const active = (activeAccountId: string | null) =>
  mocks.list.mockResolvedValue({ accounts: [], activeAccountId });

beforeEach(async () => {
  vi.resetAllMocks();
  logout.mockResolvedValue();
  active('first');
  mocks.switchTo.mockResolvedValue({ success: true, redirectTo: '/next' });
  vi.stubGlobal('location', { assign, reload });
  // The module remembers what this page has started.
  vi.resetModules();
  ({ runAccountLogout } = await import('./account-logout.js'));
});
afterEach(() => vi.unstubAllGlobals());

describe('runAccountLogout', () => {
  it('logs out once for a double click in a menu that stays open', async () => {
    render(
      <DropdownMenu open>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={() => void press()}>
            Log out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
    const item = screen.getByRole('menuitem', { name: 'Log out' });
    await act(async () => {
      fireEvent.click(item);
      fireEvent.click(item);
    });
    // Still nothing new after the answer, until the next page opens.
    await act(async () => {
      fireEvent.click(item);
    });
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.loading).toHaveBeenCalledExactlyOnceWith(
      copy.running,
      expect.anything()
    );
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('says that it failed, and the next try logs out the same account', async () => {
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press();
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      copy.failed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
    const click = new Event('click', { cancelable: true });
    mocks.error.mock.calls[0]?.[1].action.onClick(click);
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(logout).toHaveBeenCalledTimes(2));
    expect(mocks.list).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it('opens the account that is active now, and logs out nobody else', async () => {
    const ending = vi.fn();
    const stop = onSessionEnding(ending);
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press('first');
    active('second');
    await press('second');
    await press('second');
    stop();
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).toHaveBeenCalledExactlyOnceWith(
      'second',
      {},
      { signal: expect.any(AbortSignal) }
    );
    expect(ending).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
    expect(reload).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledOnce();
  });

  it.each([
    ['fails', () => Promise.reject(new Error('synthetic'))],
    ['is refused', () => Promise.resolve({ success: false, redirectTo: '/' })],
  ])(
    'says that it failed when opening the active account %s',
    async (_, reply) => {
      logout.mockRejectedValueOnce(new Error('synthetic'));
      await press('first');
      active('second');
      mocks.switchTo.mockImplementationOnce(reply);
      await press('second');
      expect(mocks.error).toHaveBeenCalledTimes(2);
      expect(assign).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();

      await press('second');
      expect(assign).toHaveBeenCalledExactlyOnceWith('/next');
      expect(logout).toHaveBeenCalledOnce();
    }
  );

  it('logs out again when nobody is active, to end the session of this browser', async () => {
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press('first');
    active(null);
    await press(null);
    expect(logout).toHaveBeenCalledTimes(2);
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['cannot be read', () => Promise.reject(new Error('synthetic'))],
    ['is an error', () => Promise.resolve({ error: 'synthetic' })],
  ])('does not log out again when the account list %s', async (_, reply) => {
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press();
    mocks.list.mockImplementation(reply);
    await press();
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenCalledTimes(2);
  });

  it('limits how long it waits for the account list and the switch', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press();
    active('second');
    await press();
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith({
      signal: expect.any(AbortSignal),
    });
  });

  it('reloads the page when the Back button restores it', async () => {
    const listen = vi.spyOn(window, 'addEventListener');
    await press();
    const [, shown] =
      listen.mock.calls.find(([type]) => type === 'pageshow') ?? [];
    listen.mockRestore();
    if (typeof shown !== 'function') throw new Error('Nothing listens');
    const pageshow = (persisted: boolean) =>
      shown(Object.assign(new Event('pageshow'), { persisted }));
    pageshow(false);
    expect(reload).not.toHaveBeenCalled();
    pageshow(true);
    expect(reload).toHaveBeenCalledOnce();
  });
});
