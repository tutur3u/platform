import { act, fireEvent, render, screen } from '@testing-library/react';
import { onSessionEnding } from '@tuturuuu/utils/session-events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../dropdown-menu';

const mocks = vi.hoisted(() => ({
  profile: vi.fn(),
  list: vi.fn(),
  switchTo: vi.fn(),
  loading: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/users', () => ({
  getCurrentUserProfile: mocks.profile,
}));
vi.mock('@tuturuuu/internal-api/auth', () => ({
  listWebAccountsWithInternalApi: mocks.list,
  switchWebAccountWithInternalApi: mocks.switchTo,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { loading: mocks.loading, error: mocks.error },
}));

const copy = {
  running: 'running',
  failed: 'failed',
  retry: 'retry',
  signedIn: 'signed in',
  changed: 'The saved account changed. You may still be signed in.',
  reload: 'reload',
};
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
  mocks.profile.mockResolvedValue({ id: 'first' });
  mocks.switchTo.mockResolvedValue({ success: true, redirectTo: '/next' });
  vi.stubGlobal('location', { assign, reload });
  // The module remembers what this page has started.
  vi.resetModules();
  ({ runAccountLogout } = await import('./account-logout.js'));
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

  it.each([
    ['original account', 'first', 'first'],
    ['unknown original', null, 'second'],
    ['matching successor', 'first', 'second'],
    ['browser session', 'first', null],
  ] as const)(
    'offers a deliberate reload for a remaining %s',
    async (_, original, current) => {
      logout.mockRejectedValueOnce(new Error('Interrupted'));
      mocks.profile.mockResolvedValueOnce({ id: current ?? 'first' });
      await press(original);
      active(current);
      await press(original);
      expect(mocks.error).toHaveBeenLastCalledWith(
        copy.signedIn,
        expect.objectContaining({
          action: expect.objectContaining({ label: copy.reload }),
        })
      );
      expect(reload).not.toHaveBeenCalled();
      mocks.error.mock.calls[1]?.[1].action.onClick(
        new Event('click', { cancelable: true })
      );
      expect(reload).toHaveBeenCalledOnce();
      expect(logout).toHaveBeenCalledOnce();
      expect(mocks.switchTo).not.toHaveBeenCalled();
    }
  );

  it('keeps Check available on a 401 when a saved account remains', async () => {
    const { InternalApiError } = await import('@tuturuuu/internal-api/client');
    logout.mockRejectedValueOnce(new Error('Interrupted'));
    await press();
    active('second');
    mocks.profile.mockRejectedValueOnce(
      new InternalApiError('Signed out', 401)
    );
    await press();
    expect(mocks.error).toHaveBeenLastCalledWith(
      copy.changed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledOnce();
  });

  describe('when the account list refuses the session', () => {
    async function check(profile: (refused: Error) => void) {
      const { InternalApiError } =
        await import('@tuturuuu/internal-api/client');
      const refused = new InternalApiError('Signed out', 401);
      logout.mockRejectedValueOnce(new Error('Interrupted'));
      await press();
      mocks.list.mockRejectedValue(refused);
      profile(refused);
      await press();
      expect(logout).toHaveBeenCalledOnce();
      expect(mocks.switchTo).not.toHaveBeenCalled();
    }

    it('opens the sign-in page once the profile is refused too', async () => {
      await check((refused) => mocks.profile.mockRejectedValue(refused));
      expect(assign).toHaveBeenCalledExactlyOnceWith('/login');
      expect(mocks.error).toHaveBeenCalledOnce();
    });

    it.each([
      ['cannot be reached', new TypeError('Failed to fetch')],
      ['takes too long', new DOMException('Timeout', 'TimeoutError')],
    ])('keeps the warning when the profile %s', async (_, failure) => {
      await check(() => mocks.profile.mockRejectedValue(failure));
      expect(assign).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenLastCalledWith(
        copy.failed,
        expect.objectContaining({
          action: expect.objectContaining({ label: copy.retry }),
        })
      );
    });

    it('never says signed out while the profile still answers', async () => {
      await check(() => mocks.profile.mockResolvedValue({ id: 'first' }));
      expect(assign).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenLastCalledWith(
        copy.signedIn,
        expect.anything()
      );
    });
  });

  it.each([500, 503])(
    'keeps the warning when the account list answers %s',
    async (status) => {
      const { InternalApiError } =
        await import('@tuturuuu/internal-api/client');
      logout.mockRejectedValueOnce(new Error('Interrupted'));
      await press();
      mocks.list.mockRejectedValue(new InternalApiError('Down', status));
      mocks.profile.mockRejectedValue(new InternalApiError('Signed out', 401));
      await press();
      expect(assign).not.toHaveBeenCalled();
      expect(mocks.profile).not.toHaveBeenCalled();
      expect(mocks.error).toHaveBeenLastCalledWith(
        copy.failed,
        expect.anything()
      );
    }
  );

  it('keeps the warning after a failed profile check and bounds the wait', async () => {
    const { InternalApiError } = await import('@tuturuuu/internal-api/client');
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    logout.mockRejectedValueOnce(new Error('Interrupted'));
    await press();
    active(null);
    mocks.profile.mockRejectedValueOnce(
      new InternalApiError('Unavailable', 503)
    );
    await press();
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
    expect(mocks.profile).toHaveBeenCalledExactlyOnceWith({
      signal: timeout.mock.results[1]?.value,
    });
    timeout.mockRestore();
    expect(mocks.error).toHaveBeenLastCalledWith(
      copy.failed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
    expect(logout).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps the warning if another tab switches just after the account read', async () => {
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press();
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      copy.failed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
    mocks.list.mockImplementationOnce(async () => {
      active('second');
      return { accounts: [], activeAccountId: 'first' };
    });
    const click = new Event('click', { cancelable: true });
    mocks.error.mock.calls[0]?.[1].action.onClick(click);
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2));
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(mocks.list).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps the next account when the original identity was unavailable', async () => {
    logout.mockRejectedValueOnce(new Error('Timeout'));
    await press(null);
    active('second');
    mocks.error.mock.calls[0]?.[1].action.onClick(
      new Event('click', { cancelable: true })
    );
    await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2));
    await press('second');
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('checks again after a delayed account change without repeating logout', async () => {
    logout.mockRejectedValueOnce(new Error('Timeout'));
    await press();
    await press();
    expect(mocks.error).toHaveBeenCalledTimes(2);
    active('second');
    await press();
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenLastCalledWith(
      copy.changed,
      expect.anything()
    );
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('keeps recovery read-only when another tab or origin changes accounts', async () => {
    const ending = vi.fn();
    const stop = onSessionEnding(ending);
    logout.mockRejectedValueOnce(new Error('Interrupted'));
    await press();
    const pending = Promise.withResolvers<{
      accounts: never[];
      activeAccountId: string;
    }>();
    mocks.list.mockReturnValueOnce(pending.promise);
    const check = press();
    active('third');
    pending.resolve({ accounts: [], activeAccountId: 'second' });
    await check;
    await press('third');
    stop();
    expect(ending).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenLastCalledWith(
      copy.changed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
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

  it('limits how long it waits for the account list', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    logout.mockRejectedValueOnce(new Error('synthetic'));
    await press();
    active('second');
    await press();
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
    timeout.mockRestore();
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith({
      signal: expect.any(AbortSignal),
    });
  });

  it('offers a check after Stay without repeating logout', async () => {
    vi.useFakeTimers();
    await press();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.error).toHaveBeenCalledWith(
      copy.failed,
      expect.objectContaining({
        action: expect.objectContaining({ label: copy.retry }),
      })
    );
    active('second');
    await press();
    expect(logout).toHaveBeenCalledOnce();
    expect(mocks.switchTo).not.toHaveBeenCalled();
    expect(mocks.error).toHaveBeenLastCalledWith(
      copy.changed,
      expect.anything()
    );
  });

  it('cancels the fallback when navigation leaves the page', async () => {
    vi.useFakeTimers();
    await press();
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.error).not.toHaveBeenCalled();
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
