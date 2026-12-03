// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { MeetingTitle } from './meeting-title';

vi.mock('@tuturuuu/internal-api', () => ({ updateMeetCallTitle: vi.fn() }));

afterEach(cleanup);

it('gives the host title editor a 44px target on touch screens', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetingTitle
          meetingId="meeting"
          title="Weekly sync"
          canManage
          onSaved={vi.fn()}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const edit = screen.getByRole('button', {
    name: messages.meet.call.edit_title_of.replace('{title}', 'Weekly sync'),
  });
  expect(edit.className).toContain('pointer-coarse:min-h-11');
});
