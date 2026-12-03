// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

vi.mock('@tuturuuu/internal-api', () => ({ getMeetAiState: vi.fn() }));
vi.mock(
  '@tuturuuu/meet-core/features/meeting-ai/notes-sharing-control',
  () => ({
    NotesSharingControl: () => null,
  })
);
vi.mock('./ai-costs', () => ({ AiCosts: () => null }));
vi.mock('./cloudflare-costs', () => ({ CloudflareCosts: () => null }));
vi.mock('./meeting-public-settings', () => ({
  MeetingPublicSettings: () => null,
}));
vi.mock('./recording-history', () => ({
  RecordingHistory: ({ accountId }: { accountId?: string }) => (
    <p data-testid="recording-history">{accountId}</p>
  ),
}));

import { EndedMeetingSettings } from './ended-meeting-settings';

afterEach(cleanup);

function renderSettings(canReadRecordings: boolean) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EndedMeetingSettings
          open
          onOpenChange={() => {}}
          accountId="account"
          wsId="ws"
          meetingId="meeting"
          canManage={false}
          canReadRecordings={canReadRecordings}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('lists recordings only for viewers the room lets read them', () => {
  renderSettings(false);
  expect(screen.queryByTestId('recording-history')).toBeNull();
  cleanup();
  renderSettings(true);
  expect(screen.getByTestId('recording-history').textContent).toBe('account');
});
