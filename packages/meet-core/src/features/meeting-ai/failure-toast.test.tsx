// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../apps/meet/messages/vi.json';

const mocks = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));

import { roomMiraFailureContext, showMeetingAiFailure } from './failure-toast';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows actionable credits guidance and logs only fixed status/code metadata', () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  showMeetingAiFailure((key) => key, {
    status: 402,
    code: 'synthetic-private-code',
    message: 'synthetic-private-provider-body',
  });
  expect(mocks.error).toHaveBeenCalledWith('failed', {
    description: 'failure_credits',
  });
  expect(warning).toHaveBeenCalledWith('Meeting AI request failed', {
    status: 402,
    code: null,
  });
  expect(
    JSON.stringify([mocks.error.mock.calls, warning.mock.calls])
  ).not.toContain('synthetic-private');
});

function FailureAction({
  error,
}: {
  error: { status: number; code?: string };
}) {
  const t = useTranslations('meet.ai');
  return (
    <button type="button" onClick={() => showMeetingAiFailure(t, error)}>
      Synthetic failure
    </button>
  );
}
for (const [locale, messages, expected] of [
  [
    'en',
    en,
    'AI credits are unavailable. Check your AI Hub balance before retrying.',
  ],
  [
    'vi',
    viMessages,
    'Không đủ tín dụng AI. Kiểm tra số dư AI Hub trước khi thử lại.',
  ],
] as const) {
  it(`${locale} renders real localized credit guidance`, () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <FailureAction error={{ status: 402 }} />
      </NextIntlClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Synthetic failure' }));
    expect(mocks.error).toHaveBeenLastCalledWith(messages.meet.ai.failed, {
      description: expected,
    });
  });
}

for (const [locale, messages, expected] of [
  ['en', en, 'open Mira and select Confirm'],
  ['vi', viMessages, 'mở Mira và chọn Xác nhận'],
] as const) {
  it(`${locale} points to Mira confirmation when starting a transcript is refused`, () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = { status: 409, code: 'MIRA_ROOM_CONSENT_REQUIRED' };
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <FailureAction error={error} />
      </NextIntlClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'Synthetic failure' }));
    expect(mocks.error).toHaveBeenLastCalledWith(
      expect.stringContaining(expected)
    );
    expect(warn).toHaveBeenCalledWith('Meeting AI request failed', error);
  });
}

const consentRefusal = { status: 409, code: 'MIRA_ROOM_CONSENT_REQUIRED' };
const roomMira = (
  acceptance: boolean,
  canAccept: boolean,
  choice: 'on' | null = 'on'
) =>
  roomMiraFailureContext({
    available: true,
    acceptance: acceptance
      ? { revision: 1, acceptorName: 'Host', capabilities: [], acceptedAt: 1 }
      : null,
    canAccept,
    choice,
  } as unknown as Parameters<typeof roomMiraFailureContext>[0]);

it('asks for Confirm only while room Mira is on', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  showMeetingAiFailure((key) => key, consentRefusal, roomMira(true, false));
  expect(mocks.error).toHaveBeenLastCalledWith('failure_mira_consent');
  // Unknown room Mira state keeps the Confirm wording.
  showMeetingAiFailure((key) => key, consentRefusal);
  expect(mocks.error).toHaveBeenLastCalledWith('failure_mira_consent');
  // The caller's own Mira is off: they are told to turn it on themselves.
  showMeetingAiFailure(
    (key) => key,
    consentRefusal,
    roomMira(true, false, null)
  );
  expect(mocks.error).toHaveBeenLastCalledWith('failure_mira_self');
});

it('asks the host to turn room Mira on while it is off', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // A participant sees no Confirm until the host turns room Mira on.
  showMeetingAiFailure((key) => key, consentRefusal, roomMira(false, false));
  expect(mocks.error).toHaveBeenLastCalledWith('failure_mira_off');
  showMeetingAiFailure((key) => key, consentRefusal, roomMira(false, true));
  expect(mocks.error).toHaveBeenLastCalledWith('failure_mira_off_host');
});
