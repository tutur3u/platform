// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  renameMeetCall: vi.fn(async (_id: string, name: string) => ({ name })),
  InternalApiError: class extends Error {},
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/ws/meetings',
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));

import { OptimisticMeetingLobby } from './optimistic-meeting-lobby';
import { optimisticMeetings } from './optimistic-meeting';

const call = messages.meet.call;

/** A New meeting whose create request failed, optionally for a lost session. */
function failedEntry(signedOut: boolean) {
  const attempt = optimisticMeetings.begin({
    title: "Linh's meeting",
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'failed', signedOut },
  });
  const entry = optimisticMeetings.read();
  if (!entry) throw new Error('no attempt');
  return entry;
}

function show(signedOut: boolean) {
  const onBack = vi.fn();
  const onRetry = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter hasMemory>
        <OptimisticMeetingLobby
          entry={failedEntry(signedOut)}
          onBack={onBack}
          onRetry={onRetry}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  return { onBack, onRetry };
}

afterEach(() => {
  cleanup();
  optimisticMeetings.clear();
  mocks.push.mockReset();
});

it('offers sign-in instead of a retry when the session has expired', () => {
  const { onBack, onRetry } = show(true);
  expect(
    screen.getByText(messages.meet.collaboration.unavailable_sign_in)
  ).toBeTruthy();
  expect(screen.queryByText(messages.meet.meetings.create_failed)).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: call.startup_sign_in_action })
  );
  expect(onRetry).not.toHaveBeenCalled();
  expect(onBack).toHaveBeenCalledOnce();
  expect(mocks.push).toHaveBeenCalledWith('/login?next=%2Fws%2Fmeetings');
});

it('keeps Retry for any other create failure', () => {
  const { onRetry } = show(false);
  expect(screen.getByText(messages.meet.meetings.create_failed)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: call.join_retry }));
  expect(onRetry).toHaveBeenCalledOnce();
  expect(mocks.push).not.toHaveBeenCalled();
});
