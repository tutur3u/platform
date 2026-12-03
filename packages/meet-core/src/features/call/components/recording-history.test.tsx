// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const api = vi.hoisted(() => ({
  readMeetRecording: vi.fn(),
  readMeetRecordings: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => api);

import { RecordingHistory } from './recording-history';

const startedAt = '2026-12-04T03:00:00.000Z';
const cached = {
  recordings: [{ sessionId: 's1', startedAt, status: 'ready' }],
};
const label = new Date(startedAt).toLocaleString();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderHistory(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  // Fresh by every staleTime: a cached grant from earlier in this tab.
  client.setQueryData(['meet-recordings', 'meeting'], cached);
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <RecordingHistory meetingId="meeting" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('never shows cached recordings while the current read is pending', () => {
  api.readMeetRecordings.mockReturnValue(new Promise(() => {}));
  renderHistory();
  expect(api.readMeetRecordings).toHaveBeenCalled();
  expect(screen.queryByText(label)).toBeNull();
});

it('drops cached recordings once the current read is refused', async () => {
  api.readMeetRecordings.mockRejectedValue(
    Object.assign(new Error('Forbidden'), { status: 403 })
  );
  renderHistory();
  expect(
    await screen.findByText(messages.meet.call.recording_access_disabled)
  ).toBeTruthy();
  expect(screen.queryByText(label)).toBeNull();
});

it('lists recordings the current read returned', async () => {
  api.readMeetRecordings.mockResolvedValue(cached);
  renderHistory();
  await waitFor(() => expect(screen.getByText(label)).toBeTruthy());
});

it('never fills a new view from a read started under an earlier grant', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let finishEarlier: (value: typeof cached) => void = () => undefined;
  api.readMeetRecordings.mockReturnValueOnce(
    new Promise((resolve) => {
      finishEarlier = resolve;
    })
  );
  const earlier = renderHistory(client);
  expect(api.readMeetRecordings).toHaveBeenCalledTimes(1);
  earlier.unmount();
  api.readMeetRecordings.mockRejectedValue(
    Object.assign(new Error('Forbidden'), { status: 403 })
  );
  renderHistory(client);
  finishEarlier(cached);
  expect(
    await screen.findByText(messages.meet.call.recording_access_disabled)
  ).toBeTruthy();
  expect(api.readMeetRecordings).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(label)).toBeNull();
});

it('never fills a view mounted while an earlier read is still pending', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let finishEarlier: (value: typeof cached) => void = () => undefined;
  api.readMeetRecordings.mockReturnValueOnce(
    new Promise((resolve) => {
      finishEarlier = resolve;
    })
  );
  renderHistory(client);
  api.readMeetRecordings.mockReturnValue(new Promise(() => {}));
  renderHistory(client);
  finishEarlier(cached);
  await waitFor(() => expect(screen.getAllByText(label)).toHaveLength(1));
  expect(screen.getAllByRole('status')).toHaveLength(1);
});
