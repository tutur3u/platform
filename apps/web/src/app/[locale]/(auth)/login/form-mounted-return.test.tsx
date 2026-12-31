// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEEP_LINK,
  INACTIVE_MOUNT_APPS,
  verifyTokenUrl,
} from '@/lib/auth/mounted-return-fixtures';
import {
  mockPrimarySignInSession,
  mocks,
  openEmailStep,
  openMoreSignInOptions,
  queryClients,
  renderLoginForm,
  renderLoginFormSearch,
  resetReturnUrlLoginMocks,
} from './login-form-test-support';

// An app mounted on the platform apex (`tuturuuu.com/<app>`, one-origin
// super-app) returns through its own verify-token page under the mount.
const mountedInventoryReturnUrl =
  'https://tuturuuu.com/inventory/verify-token?nextUrl=%2Fpersonal%2Fcatalog';

const formsReturnUrl = verifyTokenUrl('/forms', DEEP_LINK);
const formsPage = `https://tuturuuu.com/forms${DEEP_LINK}`;

async function clickButton(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  // The harness mounts no Turnstile widget, which keeps submit disabled.
  (button as HTMLButtonElement).disabled = false;
  await act(async () => {
    fireEvent.click(button);
  });
}

async function enterCode() {
  fireEvent.change(await screen.findByLabelText('otp-input'), {
    target: { value: '123456' },
  });
  await clickButton('login.verify_button');
}

/** The mocked document never unloads, so the same return can repeat. */
async function expectReturnTo(url: string) {
  await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
  expect([...new Set(mocks.replace.mock.calls.flat())]).toEqual([url]);
}

async function expectFormsPage() {
  await expectReturnTo(formsPage);
  expect(mocks.createCrossAppReturnUrlWithInternalApi).not.toHaveBeenCalled();
  expect(mocks.assign).not.toHaveBeenCalled();
}

function requireSecondStep() {
  mocks.mfaAssuranceLevel.mockResolvedValue({
    data: { currentLevel: 'aal1', nextLevel: 'aal2' },
    error: null,
  });
}

describe('LoginForm returns for apps mounted on the platform apex', () => {
  beforeEach(resetReturnUrlLoginMocks);

  afterEach(() => {
    for (const queryClient of queryClients) queryClient.clear();
    queryClients.clear();
    vi.unstubAllEnvs();
  });

  it('returns a mounted verify-token URL to its app, inside the mount', async () => {
    vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'inventory');
    const tokenizedReturnUrl =
      'https://tuturuuu.com/inventory/verify-token?nextUrl=%2Fpersonal%2Fcatalog&token=cross-app-token&originApp=web&targetApp=inventory';
    mocks.createCrossAppReturnUrlWithInternalApi.mockResolvedValue({
      returnUrl: tokenizedReturnUrl,
      targetApp: 'inventory',
    });

    renderLoginForm(mountedInventoryReturnUrl);

    await waitFor(() => {
      expect(mocks.assign).toHaveBeenCalledWith(tokenizedReturnUrl);
    });
    expect(mocks.createCrossAppReturnUrlWithInternalApi).toHaveBeenCalledWith({
      returnUrl: mountedInventoryReturnUrl,
    });
    expect(mocks.replace).not.toHaveBeenCalledWith('/personal/catalog');
  });

  it('never mints a token for an app that is not routed on the apex yet', async () => {
    renderLoginForm(mountedInventoryReturnUrl);

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith(
        'https://tuturuuu.com/inventory/personal/catalog'
      );
    });
    expect(mocks.createCrossAppReturnUrlWithInternalApi).not.toHaveBeenCalled();
    expect(mocks.assign).not.toHaveBeenCalled();
  });

  it.each([
    'https://tuturuuu.com/not-an-app/verify-token?nextUrl=%2Fx',
    'https://tuturuuu.com/platform/verify-token?nextUrl=%2Fx',
  ])('keeps platform handling for unregistered mounts: %s', async (url) => {
    renderLoginForm(url);

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith('/x');
    });
    expect(mocks.createCrossAppReturnUrlWithInternalApi).not.toHaveBeenCalled();
  });

  it.each(INACTIVE_MOUNT_APPS)(
    'returns a signed-in person to their %s page under %s',
    async (_app, base) => {
      renderLoginForm(verifyTokenUrl(base, DEEP_LINK));

      await expectReturnTo(`https://tuturuuu.com${base}${DEEP_LINK}`);
      expect(
        mocks.createCrossAppReturnUrlWithInternalApi
      ).not.toHaveBeenCalled();
    }
  );

  it.each(INACTIVE_MOUNT_APPS)(
    'keeps the token handoff for the %s host',
    async (app, _base, host) => {
      const returnUrl = verifyTokenUrl(host, DEEP_LINK);
      const tokenizedReturnUrl = `${returnUrl}&token=cross-app-token`;
      mocks.createCrossAppReturnUrlWithInternalApi.mockResolvedValue({
        returnUrl: tokenizedReturnUrl,
        targetApp: app,
      });
      renderLoginForm(returnUrl);

      await waitFor(() => {
        expect(mocks.assign).toHaveBeenCalledWith(tokenizedReturnUrl);
      });
      expect(mocks.createCrossAppReturnUrlWithInternalApi).toHaveBeenCalledWith(
        { returnUrl }
      );
      expect(mocks.replace).not.toHaveBeenCalled();
    }
  );

  it('keeps the Worlds handoff', async () => {
    const returnUrl = verifyTokenUrl('/worlds', '/worlds/explore');
    const tokenizedReturnUrl = `${returnUrl}&token=cross-app-token`;
    mocks.createCrossAppReturnUrlWithInternalApi.mockResolvedValue({
      returnUrl: tokenizedReturnUrl,
      targetApp: 'worlds',
    });
    renderLoginForm(returnUrl);

    await waitFor(() => {
      expect(mocks.assign).toHaveBeenCalledWith(tokenizedReturnUrl);
    });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('returns to the app page after a password', async () => {
    mocks.currentUserProfile = null;
    mockPrimarySignInSession('password');
    renderLoginForm(formsReturnUrl);

    await openEmailStep();
    await clickButton('login.use_password_instead');
    fireEvent.change(
      await screen.findByPlaceholderText('login.password_placeholder'),
      { target: { value: 'password1234' } }
    );
    await clickButton('login.sign_in');

    await expectFormsPage();
    expect(mocks.passwordLoginWithInternalApi).toHaveBeenCalled();
  });

  it('returns to the app page after a one-time code', async () => {
    mocks.currentUserProfile = null;
    mockPrimarySignInSession('otp');
    renderLoginForm(formsReturnUrl);

    await openEmailStep();
    fireEvent.change(
      await screen.findByPlaceholderText('login.email_username_placeholder'),
      { target: { value: 'person@example.com' } }
    );
    await clickButton('login.continue_with_email');
    await enterCode();

    await expectFormsPage();
    expect(mocks.verifyOtpWithInternalApi).toHaveBeenCalled();
  });

  it.each(INACTIVE_MOUNT_APPS)(
    'returns to the %s page under %s only after the second step',
    async (_app, base) => {
      requireSecondStep();
      renderLoginFormSearch(
        `?mfa=totp&returnUrl=${encodeURIComponent(verifyTokenUrl(base, DEEP_LINK))}`
      );

      await screen.findByText('login.two_factor_authentication');
      expect(mocks.replace).not.toHaveBeenCalled();
      await enterCode();

      await expectReturnTo(`https://tuturuuu.com${base}${DEEP_LINK}`);
      expect(mocks.mfaVerify).toHaveBeenCalled();
    }
  );

  it.each([
    ['google', /login\.continue_with_google/u],
    ['apple', /login\.continue_with_apple/u],
    ['azure', /login\.staff_microsoft/u],
  ])('gives %s the unchanged app return', async (provider, name) => {
    vi.stubEnv('WEB_APP_URL', 'https://tuturuuu.com');
    localStorage.clear();
    mocks.currentUserProfile = null;
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
    renderLoginForm(formsReturnUrl);

    if (provider !== 'google') await openMoreSignInOptions();
    await clickButton(name);

    await waitFor(() => {
      expect(mocks.signInWithOAuth).toHaveBeenCalledWith(
        expect.objectContaining({ provider })
      );
    });
    const callback = new URL(
      mocks.signInWithOAuth.mock.calls[0]?.[0]?.options?.redirectTo
    );
    expect(callback.pathname).toBe('/api/auth/callback');
    expect(callback.searchParams.get('returnUrl')).toBe(formsReturnUrl);
  });

  it.each([
    '//evil.test',
    '/\\evil.test',
    '/../admin',
    '/%2e%2e/admin',
    '/login',
  ])('sends nextUrl %s to the app root', async (nextUrl) => {
    renderLoginForm(verifyTokenUrl('/forms', nextUrl));

    await expectReturnTo('https://tuturuuu.com/forms');
  });
});
