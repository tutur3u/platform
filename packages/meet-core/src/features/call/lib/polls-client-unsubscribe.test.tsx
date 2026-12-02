// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  handleRoomPollsMessage,
  type PollChangedMessage,
  pollFenceSeq,
  useCallPolls,
} from './polls-client';

const json = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/client', () => ({
  encodePathSegment: (value: string) => value,
  getInternalApiClient: () => ({ json }),
  resolveOwnAppApiPath: (_app: string, path: string) => path,
}));

afterEach(() => {
  cleanup();
  json.mockReset();
});

const hidden = {
  type: 'polls.changed',
  pollId: 'poll',
  resultsVisible: false,
} as PollChangedMessage;

/** Reads that never return, keeping the signal each one was sent with. */
function hangingReads() {
  const signals: AbortSignal[] = [];
  json.mockImplementation(
    (_path: string, { signal }: { signal: AbortSignal }) => {
      signals.push(signal);
      return new Promise(() => {});
    }
  );
  return signals;
}

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

it('records no fence for a change that reaches no subscriber', () => {
  const before = pollFenceSeq();
  handleRoomPollsMessage('meeting-none', hidden);
  expect(pollFenceSeq()).toBe(before);
});

it('cancels a read still in flight when its last panel unsubscribes', async () => {
  const signals = hangingReads();
  const { rerender } = renderHook(
    ({ enabled }) => useCallPolls('meeting-leave', 'self', enabled, true),
    { wrapper: wrapper(), initialProps: { enabled: true } }
  );
  await waitFor(() => expect(signals).toHaveLength(1));
  rerender({ enabled: false });
  // Unfenced, the read could bring back results a later change hid.
  await waitFor(() => expect(signals[0]?.aborted).toBe(true));
  // Opening polls again reads afresh rather than waiting on the cancelled read.
  rerender({ enabled: true });
  await waitFor(() => expect(signals).toHaveLength(2));
  expect(signals[1]?.aborted).toBe(false);
});

it('keeps the read while another panel for the same account still listens', async () => {
  const signals = hangingReads();
  const Wrapper = wrapper();
  const { result, rerender } = renderHook(
    ({ first }) => {
      useCallPolls('meeting-shared', 'self', first, true);
      return useCallPolls('meeting-shared', 'self', true, true);
    },
    { wrapper: Wrapper, initialProps: { first: true } }
  );
  await waitFor(() => expect(signals).toHaveLength(1));
  rerender({ first: false });
  await new Promise((done) => setTimeout(done, 20));
  expect(signals[0]?.aborted).toBe(false);
  expect(result.current.isFetching).toBe(true);
});
