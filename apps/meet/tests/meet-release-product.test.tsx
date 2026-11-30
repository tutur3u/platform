// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../messages/en.json';
import viMessages from '../messages/vi.json';
import { MeetToolProvider } from '@meet-release-test/call/tools/context';
import {
  closeUpskiiRoom,
  handleUpskiiMessage,
  upskiiRoom,
} from '@meet-release-test/call/tools/upskii/upskii-store';
import { UpskiiToolPanel } from '@meet-release-test/call/tools/upskii/upskii-tool-panel';
import { MeetAiRefusalState } from '@meet-release-test/meet-ai-refusal/meet-ai-refusal-state';

const requestUpskiiNative = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/upskii-native', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestUpskiiNative,
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, title }: { value: string; title: string }) => (
    <svg role="img" aria-label={title} data-value={value} />
  ),
}));

const meetingId = 'release-review';

afterEach(() => {
  cleanup();
  closeUpskiiRoom(meetingId);
  vi.unstubAllEnvs();
  requestUpskiiNative.mockReset();
});

it.each([
  { locale: 'en', messages: en },
  { locale: 'vi', messages: viMessages },
])(
  'links the $locale owner prompt to Mira settings and explains the gate to members',
  ({ locale, messages }) => {
    const copy = messages.meet.ai_refusal;
    const enablePath = '/r/release-review?settingsTab=mira';
    const view = render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <MeetAiRefusalState
          meetingId={meetingId}
          refusal={{ code: 'terms_required', viewerIsOwner: true, enablePath }}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByRole('alert').textContent).toContain(
      copy.terms_required_owner
    );
    expect(
      screen.getByRole('link', { name: copy.accept_terms }).getAttribute('href')
    ).toBe(enablePath);

    view.rerender(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <MeetAiRefusalState
          meetingId={meetingId}
          refusal={{ code: 'terms_required', viewerIsOwner: false }}
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByRole('alert').textContent).toBe(
      copy.terms_required_member
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  }
);

it('renders the QR and external link when native Upskii access is refused', async () => {
  vi.stubEnv('NEXT_PUBLIC_MEET_UPSKII_NATIVE_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_MEET_UPSKII_LIVE_ENABLED', 'true');
  requestUpskiiNative.mockRejectedValue(
    new InternalApiError('Access refused', 403, 'FORBIDDEN')
  );

  const url = 'https://app.upskii.com/classes/c1/assessments/a1';
  act(() => {
    upskiiRoom(meetingId).open(() => true);
    handleUpskiiMessage(
      meetingId,
      {
        type: 'upskii.presentation',
        presentation: {
          item: {
            kind: 'assessment',
            id: 'a1',
            title: 'Check-in',
            classTitle: 'Class',
            url,
          },
          presenterId: 'host',
          startedAt: '2026-12-05T08:00:00Z',
          revision: 1,
        },
      },
      () => true
    );
  });

  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={en}>
        <MeetToolProvider
          value={{
            meetingId,
            accountId: 'member',
            requiresAccount: false,
            enabled: true,
            canManage: false,
            close: () => undefined,
          }}
        >
          <UpskiiToolPanel meetingId={meetingId} />
        </MeetToolProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );

  const copy = en.meet.call.upskii;
  expect((await screen.findByRole('alert')).textContent).toBe(
    copy.native.error
  );
  fireEvent.click(screen.getByText(copy.native.fallback));
  expect(
    screen.getByRole('link', { name: copy.open }).getAttribute('href')
  ).toBe(url);
  expect(screen.getByRole('img').getAttribute('data-value')).toBe(url);
});
