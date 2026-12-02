// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CallChatMessage } from '../lib/call-state';
import { PROACTIVE_MIRA_INSTRUCTIONS } from '../server/proactive-instructions';
import { useProactiveMira } from './use-proactive-mira';

const api = vi.hoisted(() => ({
  ask: vi.fn(),
  readConsent: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  askMeetAssistantProactively: api.ask,
  readRoomMiraConsent: api.readConsent,
  InternalApiError: class extends Error {
    constructor(
      message: string,
      public status: number
    ) {
      super(message);
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function Harness({
  chat,
  roomEnabled = true,
}: {
  chat: readonly CallChatMessage[];
  roomEnabled?: boolean;
}) {
  useProactiveMira({
    meetingId: 'meeting-1',
    chat,
    selfUserId: 'user-1',
    accountId: 'account-1',
    roomEnabled,
  });
  return null;
}

it('does not swallow a fresh question sent while initial room Mira consent is still loading', async () => {
  let resolveConsent!: (value: unknown) => void;
  api.readConsent.mockReturnValue(
    new Promise((resolve) => {
      resolveConsent = resolve;
    })
  );
  api.ask.mockResolvedValue({ ok: true });
  const client = new QueryClient();
  const { rerender } = render(
    <QueryClientProvider client={client}>
      <Harness chat={[]} />
    </QueryClientProvider>
  );

  const question: CallChatMessage = {
    id: 'msg-1',
    body: 'What is the difference between TCP and UDP?',
    userId: 'user-1',
    accountId: 'account-1',
    displayName: 'Host',
    createdAt: new Date().toISOString(),
  };

  // Message arrives while consent query is still pending.
  rerender(
    <QueryClientProvider client={client}>
      <Harness chat={[question]} />
    </QueryClientProvider>
  );
  expect(api.ask).not.toHaveBeenCalled();

  // Once consent resolves ready=true, the fresh question must be asked.
  resolveConsent({ available: true, ready: true });
  await waitFor(() =>
    expect(api.ask).toHaveBeenCalledWith(
      'meeting-1',
      'msg-1',
      expect.any(String)
    )
  );
});

it('instructs proactive Mira to answer questions addressed to Mira by name and factual questions in untitled meetings', () => {
  expect(PROACTIVE_MIRA_INSTRUCTIONS).toMatch(/addressed to Mira/i);
  expect(PROACTIVE_MIRA_INSTRUCTIONS).toMatch(/untitled/i);
});
