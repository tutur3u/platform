import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { vi } from 'vitest';
import LoginForm from './form';
import type { InitialLoginView } from './login-view';

const mocks = vi.hoisted(() => ({
  assign: vi.fn(),
  createCrossAppReturnUrlWithInternalApi: vi.fn(),
  createMfaMobileApprovalChallengeWithInternalApi: vi.fn(),
  currentUserProfile: null as {
    avatar_url: string | null;
    display_name: string | null;
    email: string | null;
    full_name: string | null;
    id: string;
  } | null,
  getOtpSettings: vi.fn(),
  getClaims: vi.fn(),
  getUser: vi.fn(),
  mfaAssuranceLevel: vi.fn(),
  mfaChallenge: vi.fn(),
  mfaListFactors: vi.fn(),
  mfaVerify: vi.fn(),
  passwordLoginWithInternalApi: vi.fn(),
  pollMfaMobileApprovalChallengeWithInternalApi: vi.fn(),
  refreshSession: vi.fn(),
  reload: vi.fn(),
  replace: vi.fn(),
  resolveCrossAppReturnUrlWithInternalApi: vi.fn(),
  routerPush: vi.fn(),
  routerRefresh: vi.fn(),
  routerReplace: vi.fn(),
  searchParams: new URLSearchParams(),
  sendOtpWithInternalApi: vi.fn(),
  signInWithOAuth: vi.fn(),
  signOut: vi.fn(),
  savedAccounts: [] as NonNullable<InitialLoginView['savedAccounts']>,
  logoutAll: vi.fn(),
  switchAccount: vi.fn(),
  verifyOtpWithInternalApi: vi.fn(),
}));

vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: () => <div data-testid="turnstile" />,
}));

vi.mock('@tuturuuu/ui/input-otp', () => ({
  InputOTP: ({
    'aria-describedby': describedBy,
    disabled,
    maxLength,
    onChange,
    value,
  }: {
    'aria-describedby'?: string;
    disabled?: boolean;
    maxLength?: number;
    onChange?: (value: string) => void;
    value?: string;
  }) => (
    <input
      aria-describedby={describedBy}
      aria-label="otp-input"
      disabled={disabled}
      maxLength={maxLength}
      onChange={(event) => onChange?.(event.target.value)}
      value={value ?? ''}
    />
  ),
  InputOTPGroup: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
  InputOTPSlot: () => null,
}));

vi.mock('@tuturuuu/internal-api/auth', () => ({
  signOutBrowserSession: (auth: {
    signOut: (options: { scope: 'local' }) => Promise<unknown>;
  }) => auth.signOut({ scope: 'local' }),
  createCrossAppReturnUrlWithInternalApi: (
    ...args: Parameters<typeof mocks.createCrossAppReturnUrlWithInternalApi>
  ) => mocks.createCrossAppReturnUrlWithInternalApi(...args),
  createMfaMobileApprovalChallengeWithInternalApi: (
    ...args: Parameters<
      typeof mocks.createMfaMobileApprovalChallengeWithInternalApi
    >
  ) => mocks.createMfaMobileApprovalChallengeWithInternalApi(...args),
  getOtpSettings: (...args: Parameters<typeof mocks.getOtpSettings>) =>
    mocks.getOtpSettings(...args),
  passwordLoginWithInternalApi: (
    ...args: Parameters<typeof mocks.passwordLoginWithInternalApi>
  ) => mocks.passwordLoginWithInternalApi(...args),
  pollMfaMobileApprovalChallengeWithInternalApi: (
    ...args: Parameters<
      typeof mocks.pollMfaMobileApprovalChallengeWithInternalApi
    >
  ) => mocks.pollMfaMobileApprovalChallengeWithInternalApi(...args),
  resolveCrossAppReturnUrlWithInternalApi: (
    ...args: Parameters<typeof mocks.resolveCrossAppReturnUrlWithInternalApi>
  ) => mocks.resolveCrossAppReturnUrlWithInternalApi(...args),
  sendOtpWithInternalApi: (
    ...args: Parameters<typeof mocks.sendOtpWithInternalApi>
  ) => mocks.sendOtpWithInternalApi(...args),
  verifyOtpWithInternalApi: (
    ...args: Parameters<typeof mocks.verifyOtpWithInternalApi>
  ) => mocks.verifyOtpWithInternalApi(...args),
}));

vi.mock('@tuturuuu/supabase/next/auth-browser', () => ({
  createAuthClient: () => ({
    auth: {
      getUser: mocks.getUser,
      mfa: {
        challenge: mocks.mfaChallenge,
        getAuthenticatorAssuranceLevel: mocks.mfaAssuranceLevel,
        listFactors: mocks.mfaListFactors,
        verify: mocks.mfaVerify,
      },
      refreshSession: mocks.refreshSession,
      signInWithOAuth: mocks.signInWithOAuth,
      signOut: mocks.signOut,
    },
  }),
}));

vi.mock('@tuturuuu/supabase/next/client', () => ({
  createClient: () => ({
    auth: {
      getClaims: mocks.getClaims,
      getUser: mocks.getUser,
      mfa: { listFactors: mocks.mfaListFactors },
    },
  }),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/constants/common', () => ({
  DEV_MODE: true,
}));

vi.mock('@/context/account-switcher-context', () => ({
  useAccountSwitcher: () => ({
    accounts: mocks.savedAccounts,
    logoutAll: mocks.logoutAll,
    activeAccountId: 'user-1',
    isInitialized: true,
    switchAccount: mocks.switchAccount,
  }),
}));

vi.mock('@/hooks/use-current-user-profile', () => ({
  useCurrentUserProfile: () => ({
    data: mocks.currentUserProfile,
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.routerPush,
    refresh: mocks.routerRefresh,
    replace: mocks.routerReplace,
  }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

vi.mock('framer-motion', () => {
  const createMotionComponent =
    (tag: keyof React.JSX.IntrinsicElements) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      React.createElement(tag, props, children);

  return {
    AnimatePresence: ({ children }: { children?: ReactNode }) => (
      <>{children}</>
    ),
    motion: new Proxy(
      {},
      {
        get: (_target, tag: string) =>
          createMotionComponent(tag as keyof React.JSX.IntrinsicElements),
      }
    ),
  };
});

function setWindowLocation(url: URL) {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      assign: mocks.assign,
      href: url.toString(),
      origin: url.origin,
      hash: url.hash,
      pathname: url.pathname,
      reload: mocks.reload,
      replace: mocks.replace,
      search: url.search,
    },
  });
}

export const queryClients = new Set<QueryClient>();

export function renderLoginFormSearch(
  search = '',
  options: {
    deferAuthSurfaceUntilSessionCheck?: boolean;
    initialView?: InitialLoginView;
    loginViewPending?: boolean;
    origin?: string;
  } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });
  queryClients.add(queryClient);

  mocks.searchParams = new URLSearchParams(search);
  setWindowLocation(
    new URL(`/login${search}`, options.origin ?? 'https://tuturuuu.com')
  );

  const login = () => (
    <QueryClientProvider client={queryClient}>
      <LoginForm
        deferAuthSurfaceUntilSessionCheck={
          options.deferAuthSurfaceUntilSessionCheck
        }
        loginView={
          options.initialView || options.loginViewPending
            ? {
                data: options.initialView,
                pending: Boolean(options.loginViewPending),
              }
            : undefined
        }
      />
    </QueryClientProvider>
  );

  const view = render(login());
  return {
    queryClient,
    rerender: () => {
      const url = new URL(window.location.href);
      url.search = mocks.searchParams.toString();
      setWindowLocation(url);
      view.rerender(login());
    },
  };
}

export function renderLoginForm(
  returnUrl: string,
  options: {
    deferAuthSurfaceUntilSessionCheck?: boolean;
    origin?: string;
  } = {}
) {
  return renderLoginFormSearch(`?returnUrl=${encodeURIComponent(returnUrl)}`, {
    deferAuthSurfaceUntilSessionCheck:
      options.deferAuthSurfaceUntilSessionCheck,
    origin: options.origin,
  });
}

export function mockPrimarySignInSession(method: 'password' | 'otp') {
  mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const signIn =
    method === 'password'
      ? mocks.passwordLoginWithInternalApi
      : mocks.verifyOtpWithInternalApi;
  signIn.mockImplementation(async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: { email: 'person@example.com', id: 'user-1' } },
      error: null,
    });
    return method === 'password' ? { success: true } : {};
  });
}

/** Signed-in user with verified TOTP, as the returnUrl navigation suites expect. */
export function resetReturnUrlLoginMocks() {
  vi.clearAllMocks();
  mocks.currentUserProfile = {
    avatar_url: null,
    display_name: 'Person Example',
    email: 'person@example.com',
    full_name: null,
    id: 'user-1',
  };
  mocks.getOtpSettings.mockResolvedValue({ otpEnabled: true });
  mocks.getUser.mockResolvedValue({
    data: {
      user: {
        email: 'person@example.com',
        id: 'user-1',
      },
    },
  });
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'user-1' } },
    error: null,
  });
  mocks.mfaAssuranceLevel.mockResolvedValue({
    data: {
      currentLevel: 'aal1',
      nextLevel: 'aal1',
    },
  });
  mocks.mfaListFactors.mockResolvedValue({
    data: {
      totp: [
        {
          id: 'factor-1',
          status: 'verified',
        },
      ],
    },
    error: null,
  });
  mocks.mfaChallenge.mockResolvedValue({
    data: {
      id: 'challenge-1',
    },
    error: null,
  });
  mocks.mfaVerify.mockResolvedValue({ error: null });
  mocks.resolveCrossAppReturnUrlWithInternalApi.mockResolvedValue({
    error: 'Invalid returnUrl',
  });
  mocks.createMfaMobileApprovalChallengeWithInternalApi.mockResolvedValue({
    challenge: {
      expiresAt: '2026-06-11T03:10:00.000Z',
      id: 'mobile-challenge-1',
      pairCode: '123456',
    },
    secret: 'mobile-secret',
  });
  mocks.pollMfaMobileApprovalChallengeWithInternalApi.mockResolvedValue({
    mobileMfaVerified: false,
    status: 'pending',
  });
  mocks.passwordLoginWithInternalApi.mockResolvedValue({ success: true });
  mocks.refreshSession.mockResolvedValue({ error: null });
  mocks.sendOtpWithInternalApi.mockResolvedValue({});
  mocks.signInWithOAuth.mockResolvedValue({ error: null });
  mocks.verifyOtpWithInternalApi.mockResolvedValue({});
}

/** Opens the email step from the first sign-in step. */
/** The email field leads the first step; waits until it renders. */
export async function openEmailStep() {
  const { screen } = await import('@testing-library/react');
  await screen.findByPlaceholderText('login.email_username_placeholder');
}

/** Opens the "More sign-in options" disclosure on the first step. */
export async function openMoreSignInOptions() {
  const { fireEvent, screen } = await import('@testing-library/react');
  fireEvent.click(
    await screen.findByRole('button', { name: /login\.more_sign_in_options/u })
  );
}

export { mocks };
