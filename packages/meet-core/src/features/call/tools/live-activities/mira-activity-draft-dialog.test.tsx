// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../../../apps/meet/messages/vi.json';
import { MiraActivityDraftDialog } from './mira-activity-draft-dialog';

afterEach(cleanup);

it.each([
  { locale: 'en', messages: en, close: 'Close' },
  { locale: 'vi', messages: vietnamese, close: 'Đóng' },
])(
  'closes the flashcard draft using the $locale accessible button name',
  ({ locale, messages, close }) => {
    render(
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        timeZone="UTC"
      >
        <QueryClientProvider client={new QueryClient()}>
          <MiraActivityDraftDialog
            meetingId="room"
            kind="flashcards"
            enabled
            onApply={vi.fn()}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: messages.meet.call.live_activities.mira_draft.trigger,
      })
    );
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: close,
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  }
);
