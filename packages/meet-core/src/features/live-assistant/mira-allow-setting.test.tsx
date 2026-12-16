// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import { MiraAllowSetting } from './mira-allow-setting';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  read: vi.fn(),
  toast: vi.fn(),
  withdraw: vi.fn(),
  withdrawInCall: vi.fn(),
  hold: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  confirmMeetMiraAccountFromSettings: mocks.confirm,
  readMeetMiraAccountConfirmation: mocks.read,
  withdrawMeetMiraAccount: mocks.withdrawInCall,
  withdrawMeetMiraAccountFromSettings: mocks.withdraw,
}));
vi.mock('../meeting-ai/self-hold', () => ({ holdSelfCapture: mocks.hold }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toast } }));

const accountId = 'synthetic-account';
const copy = messages.meet.mira_consent;

function show(confirmed: boolean, confirmable = true, meetingId?: string) {
  mocks.read.mockResolvedValue({ accountId, confirmed, confirmable });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <MiraAllowSetting accountId={accountId} meetingId={meetingId} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return screen.findByRole('switch', { name: copy.allow_in_meetings });
}

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('describes the account-wide scope on the switch', async () => {
  const toggle = await show(true);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  const description = document.getElementById(
    toggle.getAttribute('aria-describedby') ?? ''
  );
  expect(description?.textContent).toBe(copy.allow_in_meetings_description);
});

it('turns off at once and withdraws the confirmation', async () => {
  const pending = deferred<{ ok: true }>();
  mocks.withdraw.mockReturnValue(pending.promise);
  const toggle = await show(true);
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  );
  expect(mocks.withdraw).toHaveBeenCalledExactlyOnceWith(accountId);
  expect(screen.queryByRole('dialog')).toBeNull();
  pending.resolve({ ok: true });
  await waitFor(() =>
    expect((toggle as HTMLButtonElement).disabled).toBe(false)
  );
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(mocks.toast).not.toHaveBeenCalled();
});

it('also stops listening to this person in the call they are in', async () => {
  mocks.withdrawInCall.mockResolvedValue({ available: true });
  const toggle = await show(true, true, 'meeting');
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.withdrawInCall).toHaveBeenCalledExactlyOnceWith(
      'meeting',
      accountId,
      'en'
    )
  );
  expect(mocks.hold).toHaveBeenCalledExactlyOnceWith('meeting');
  expect(mocks.withdraw).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  );
});

it('turns back on and reports a withdrawal that failed', async () => {
  mocks.withdraw.mockRejectedValue(new Error('unavailable'));
  const toggle = await show(true);
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledWith(copy.withdraw_account_failed)
  );
  expect(toggle.getAttribute('aria-checked')).toBe('true');
});

it('asks for the account statement before turning on', async () => {
  mocks.confirm.mockResolvedValue({ ok: true });
  const toggle = await show(false);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(toggle);

  const dialog = await screen.findByRole('dialog');
  expect(dialog.textContent).toContain(copy.account_statement);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(mocks.confirm).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: copy.confirm }));
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(accountId, 'en');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('stays off when the statement is dismissed or cannot be saved', async () => {
  mocks.confirm.mockRejectedValue(new Error('unavailable'));
  const toggle = await show(false);
  fireEvent.click(toggle);
  fireEvent.click(await screen.findByRole('button', { name: copy.not_now }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.confirm).not.toHaveBeenCalled();

  fireEvent.click(toggle);
  fireEvent.click(await screen.findByRole('button', { name: copy.confirm }));
  expect((await screen.findByRole('alert')).textContent).toBe(copy.save_failed);
  expect(toggle.getAttribute('aria-checked')).toBe('false');
});

it('cannot turn on where the account confirmation flow is off', async () => {
  const toggle = await show(false, false);
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
});

it('offers a retry when the confirmation cannot be read', async () => {
  mocks.read.mockRejectedValue(new Error('unavailable'));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
        <MiraAllowSetting accountId={accountId} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    copy.withdraw_account_load_failed
  );
  expect(screen.queryByRole('switch')).toBeNull();
});
