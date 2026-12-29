// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Reauthenticate } from './reauthenticate';

const mocks = vi.hoisted(() => ({
  listFactors: vi.fn(),
  challengeAndVerify: vi.fn(),
  refresh: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('@tuturuuu/supabase/next/client', () => ({
  createClient: () => ({
    auth: {
      mfa: {
        challengeAndVerify: mocks.challengeAndVerify,
        listFactors: mocks.listFactors,
      },
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../login/required-mfa-enrollment', () => ({
  RequiredMfaEnrollment: ({ children }: { children: React.ReactNode }) =>
    children,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.listFactors.mockResolvedValue({
    data: { totp: [{ id: 'current-factor', status: 'verified' }] },
    error: null,
  });
  mocks.challengeAndVerify.mockResolvedValue({ error: null });
});
function setup(onVerified?: () => void) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <Reauthenticate loginPath="/en/login" onVerified={onVerified} />
    </QueryClientProvider>
  );
}
async function submitCode(onVerified?: () => void) {
  setup(onVerified);
  expect(
    screen.getByRole('button', { name: 'required_mfa_verify' })
  ).toBeDisabled();
  fireEvent.change(await screen.findByLabelText('verification_code_label'), {
    target: { value: '123456' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'required_mfa_verify' }));
}
function factors(...totp: { id: string; status: string }[]) {
  mocks.listFactors.mockResolvedValue({ data: { totp }, error: null });
}
/** Only this authenticator accepts the code. */
function acceptedBy(id?: string) {
  mocks.challengeAndVerify.mockImplementation(async ({ factorId }) => ({
    error: factorId === id ? null : Error('rejected'),
  }));
}
const tried = () =>
  mocks.challengeAndVerify.mock.calls.map(([call]) => call.factorId);

it('uses the existing provider MFA service and refreshes server authorization after verification', async () => {
  await submitCode();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  expect(mocks.challengeAndVerify.mock.calls).toEqual([
    [{ factorId: 'current-factor', code: '123456' }],
  ]);
});
it('shows an accessible failure and keeps the user on the page on rejected MFA', async () => {
  acceptedBy();
  await submitCode();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'required_mfa_error'
  );
  expect(tried()).toEqual(['current-factor']);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('tells the caller only about an accepted code', async () => {
  const onVerified = vi.fn();
  mocks.challengeAndVerify.mockResolvedValueOnce({ error: Error('rejected') });
  await submitCode(onVerified);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(onVerified).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'required_mfa_verify' }));
  await waitFor(() => expect(onVerified).toHaveBeenCalledTimes(1));
});
it('accepts a code from any verified authenticator and stops at the first that accepts', async () => {
  factors(
    { id: 'first', status: 'verified' },
    { id: 'second', status: 'verified' },
    { id: 'third', status: 'verified' }
  );
  acceptedBy('second');
  await submitCode();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  expect(tried()).toEqual(['first', 'second']);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('goes on to the next authenticator when a request breaks off', async () => {
  factors(
    { id: 'first', status: 'verified' },
    { id: 'second', status: 'verified' }
  );
  mocks.challengeAndVerify.mockRejectedValueOnce(Error('network'));
  await submitCode();
  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(1));
  expect(tried()).toEqual(['first', 'second']);
});
it('shows the same failure once every verified authenticator has refused', async () => {
  factors(
    { id: 'first', status: 'verified' },
    { id: 'second', status: 'verified' }
  );
  acceptedBy();
  await submitCode();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'required_mfa_error'
  );
  expect(tried()).toEqual(['first', 'second']);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('never tries an unverified authenticator, even one that would accept', async () => {
  factors(
    { id: 'pending', status: 'unverified' },
    { id: 'current', status: 'verified' }
  );
  acceptedBy('pending');
  await submitCode();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'required_mfa_error'
  );
  expect(tried()).toEqual(['current']);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('refuses without a verified authenticator', async () => {
  factors({ id: 'pending', status: 'unverified' });
  await submitCode();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'required_mfa_error'
  );
  expect(tried()).toEqual([]);
  expect(mocks.refresh).not.toHaveBeenCalled();
});
it('signs in again through the step-up login path, outside the code card', async () => {
  const assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { assign },
  });
  mocks.signOut.mockResolvedValue({ error: null });
  setup();
  fireEvent.click(
    screen.getByRole('button', { name: 'reauthenticate_sign_in_instead' })
  );
  await waitFor(() => expect(assign).toHaveBeenCalledWith('/en/login'));
  expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
});
