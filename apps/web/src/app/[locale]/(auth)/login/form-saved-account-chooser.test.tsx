// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mocks,
  queryClients,
  renderLoginFormSearch,
} from './login-form-test-support';
import type { InitialLoginView } from './login-view';

const savedAccount = {
  email: 'saved@example.com',
  id: 'saved-user',
  metadata: {
    addedAt: null,
    avatarUrl: null,
    displayName: 'Saved Person',
    lastActiveAt: null,
    lastRoute: null,
    lastWorkspaceId: null,
  },
};

function view(overrides: Partial<InitialLoginView> = {}): InitialLoginView {
  return {
    hasSession: false,
    sessionStatus: 'absent',
    providerHint: 'google',
    returnApp: null,
    savedAccounts: [savedAccount],
    session: null,
    ...overrides,
  };
}

const edufestSearch = `?provider=google&returnUrl=${encodeURIComponent(
  'https://showcase.ieeai.net/edufest/verify-token?state=s'
)}`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.currentUserProfile = null;
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  mocks.getClaims.mockResolvedValue({ data: { claims: null }, error: null });
  mocks.getOtpSettings.mockResolvedValue({ otpEnabled: true });
  mocks.mfaAssuranceLevel.mockResolvedValue({
    data: { currentLevel: 'aal1', nextLevel: 'aal1' },
  });
  mocks.resolveCrossAppReturnUrlWithInternalApi.mockResolvedValue({
    appName: 'EduFest Booth Hall',
    targetApp: 'edufest',
  });
  mocks.signInWithOAuth.mockResolvedValue({ error: null });
  mocks.switchAccount.mockResolvedValue({ success: true });
});

afterEach(() => {
  for (const client of queryClients) client.clear();
  queryClients.clear();
  mocks.savedAccounts = [];
});

describe('LoginForm saved-account chooser', () => {
  it('offers saved accounts on first paint instead of a forced provider redirect', async () => {
    renderLoginFormSearch(edufestSearch, { initialView: view() });

    expect(screen.getByText('login.choose_account_title')).toBeInTheDocument();
    expect(screen.getByText('Saved Person')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'account_switcher.logout_all_remove' })
    ).toBeInTheDocument();
    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('button', { name: 'login.continue_with_email' })
    ).not.toBeInTheDocument();
  });

  it('switches to a picked saved account', async () => {
    renderLoginFormSearch(edufestSearch, { initialView: view() });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Saved Person/ }));
    });

    expect(mocks.switchAccount).toHaveBeenCalledWith('saved-user', {
      targetRoute: expect.stringContaining('/login?provider=google'),
    });
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('fast-tracks the hinted provider only after "Use another account"', async () => {
    renderLoginFormSearch(edufestSearch, { initialView: view() });

    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole('button', { name: 'login.use_another_account' })
    );

    await waitFor(() => {
      expect(mocks.signInWithOAuth).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'google' })
      );
    });
  });

  it('starts the hinted provider at once when the device has no saved accounts', async () => {
    renderLoginFormSearch('?provider=google', {
      initialView: view({ savedAccounts: [] }),
    });

    await waitFor(() => {
      expect(mocks.signInWithOAuth).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'google' })
      );
    });
    expect(
      screen.queryByText('login.choose_account_title')
    ).not.toBeInTheDocument();
  });

  it('waits for a click when another tab removes the last saved account', async () => {
    const initialView = view();
    const login = renderLoginFormSearch('?provider=google', { initialView });
    await screen.findByText('Saved Person');
    initialView.savedAccounts = [];
    login.rerender();
    await screen.findByText('account_switcher.no_accounts_found');
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'login.use_another_account' })
    );
    await waitFor(() => expect(mocks.signInWithOAuth).toHaveBeenCalledTimes(1));
  });

  it.each(['', '?provider=google'])(
    'keeps retry available after a lost response on /login%s',
    async (search) => {
      const initialView = view({ providerHint: search ? 'google' : null });
      mocks.savedAccounts = [savedAccount];
      mocks.logoutAll
        .mockRejectedValueOnce(new Error('lost response'))
        .mockResolvedValueOnce(undefined);
      const login = renderLoginFormSearch(search, { initialView });
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'account_switcher.logout_all_remove',
        })
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'account_switcher.logout_all' })
      );
      await screen.findByText('account_switcher.logout_all_error');
      initialView.savedAccounts = [];
      mocks.savedAccounts = [];
      login.rerender();
      expect(
        screen.getByText('account_switcher.logout_all_error')
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', {
          name: 'account_switcher.logout_all_retry',
        })
      );
      expect(mocks.logoutAll).toHaveBeenCalledOnce();
      fireEvent.click(
        screen.getByRole('button', { name: 'account_switcher.logout_all' })
      );
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mocks.logoutAll).toHaveBeenCalledTimes(2);
      expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    }
  );

  it.each(['', '?provider=google'])(
    'keeps retry after Escape and an empty refetch before rejection on /login%s',
    async (search) => {
      const initialView = view({ providerHint: search ? 'google' : null });
      mocks.savedAccounts = [savedAccount];
      const pending = Promise.withResolvers<void>();
      mocks.logoutAll
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(undefined);
      const login = renderLoginFormSearch(search, { initialView });
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'account_switcher.logout_all_remove',
        })
      );
      fireEvent.click(
        screen.getByRole('button', { name: 'account_switcher.logout_all' })
      );
      await waitFor(() => expect(mocks.logoutAll).toHaveBeenCalledOnce());
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('alertdialog')).toBeVisible();
      initialView.savedAccounts = [];
      mocks.savedAccounts = [];
      login.rerender();
      expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
      await act(async () => {
        pending.reject(new Error('lost response'));
        await pending.promise.catch(() => {});
      });
      await screen.findByText('account_switcher.logout_all_error');
      expect(
        screen.getByText('account_switcher.logout_all_error')
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', {
          name: 'account_switcher.logout_all_retry',
        })
      );
      expect(mocks.logoutAll).toHaveBeenCalledOnce();
      fireEvent.click(
        screen.getByRole('button', { name: 'account_switcher.logout_all' })
      );
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(mocks.logoutAll).toHaveBeenCalledTimes(2);
      expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
    }
  );

  it.each([
    '',
    'name',
    'saved@@example.com',
    'saved@example..com',
    'saved@-example.com',
    'saved@example.com extra',
  ])(
    'hides invalid identifiers and full names on ordinary login (%s)',
    async (email) => {
      mocks.savedAccounts = [{ ...savedAccount, email }];
      renderLoginFormSearch('');
      expect(
        await screen.findByText('login.unknown_account')
      ).toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain(
        savedAccount.metadata.displayName
      );
      if (email.includes('@'))
        expect(document.body.innerHTML).not.toContain(email);
    }
  );

  it('shows the remaining saved accounts after partial cleanup on plain login', async () => {
    mocks.savedAccounts = [
      savedAccount,
      { ...savedAccount, id: 'other', email: 'other@example.com' },
    ];
    mocks.logoutAll.mockImplementationOnce(async () => {
      mocks.savedAccounts = [savedAccount];
      throw new Error('incomplete');
    });
    const login = renderLoginFormSearch('');
    expect(await screen.findByText('o•••@example.com')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(savedAccount.email);
    expect(document.body.innerHTML).not.toContain('other@example.com');
    fireEvent.click(
      screen.getByRole('button', { name: 'account_switcher.logout_all_remove' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'account_switcher.logout_all' })
    );
    await screen.findByText('account_switcher.logout_all_error');
    login.rerender();
    expect(screen.queryByText('o•••@example.com')).not.toBeInTheDocument();
    expect(screen.getByText('s•••@example.com')).toBeInTheDocument();
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('keeps the plain sign-in form for a request without a hint or cross-app return', async () => {
    renderLoginFormSearch('', {
      initialView: view({ providerHint: null }),
    });

    expect(
      screen.queryByText('login.choose_account_title')
    ).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('never auto-starts the hinted provider in add-account mode', async () => {
    renderLoginFormSearch('?provider=google&multiAccount=true', {
      initialView: view(),
    });

    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    expect(
      screen.queryByText('login.choose_account_title')
    ).not.toBeInTheDocument();
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('waits for a click when the saved accounts could not be read', async () => {
    renderLoginFormSearch('?provider=google', {
      initialView: view({ savedAccounts: null }),
    });

    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });

  it('does not carry "Use another account" into an add-account request', async () => {
    const rendered = renderLoginFormSearch(edufestSearch, {
      initialView: view(),
    });
    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    mocks.signInWithOAuth.mockClear();
    mocks.searchParams = new URLSearchParams(
      `?provider=github&multiAccount=true`
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'login.use_another_account' })
    );
    rendered.rerender();

    await waitFor(() => expect(mocks.getUser).toHaveBeenCalled());
    expect(mocks.signInWithOAuth).not.toHaveBeenCalled();
  });
});
