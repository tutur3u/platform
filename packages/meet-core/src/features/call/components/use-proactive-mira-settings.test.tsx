// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { MeetProactiveSettings } from '@tuturuuu/realtime/meet';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CallChatMessage } from '../lib/call-state';
import { useProactivePending } from '../lib/proactive-pending';
import {
  gateProactiveAnswer,
  proactiveMiraInstructions,
} from '../server/proactive-instructions';
import { useProactiveMira } from './use-proactive-mira';

const api = vi.hoisted(() => ({ ask: vi.fn(), readConsent: vi.fn() }));

vi.mock('@tuturuuu/internal-api', () => ({
  askMeetAssistantProactively: api.ask,
  readRoomMiraConsent: api.readConsent,
  InternalApiError: class extends Error {},
}));

beforeEach(() => {
  api.readConsent.mockResolvedValue({ available: true, ready: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

let pendingSeen = false;
function Harness({
  chat,
  settings,
}: {
  chat: readonly CallChatMessage[];
  settings?: MeetProactiveSettings;
}) {
  useProactiveMira({
    meetingId: 'meeting-1',
    chat,
    selfUserId: 'user-1',
    accountId: 'account-1',
    roomEnabled: true,
    settings,
  });
  if (useProactivePending('meeting-1', 'msg-1')) pendingSeen = true;
  return null;
}

const question = (createdAt = new Date()): CallChatMessage => ({
  id: 'msg-1',
  body: 'What is the difference between TCP and UDP?',
  userId: 'user-1',
  accountId: 'account-1',
  displayName: 'Host',
  createdAt: createdAt.toISOString(),
});

async function mount(settings?: MeetProactiveSettings, consent = true) {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Harness chat={[]} settings={settings} />
    </QueryClientProvider>
  );
  if (consent) await waitFor(() => expect(api.readConsent).toHaveBeenCalled());
  await act(async () => undefined);
  const update = (chat: CallChatMessage[]) =>
    view.rerender(
      <QueryClientProvider client={client}>
        <Harness chat={chat} settings={settings} />
      </QueryClientProvider>
    );
  return update;
}

it('asks at once by default and marks the question as being answered', async () => {
  pendingSeen = false;
  let finish!: (value: unknown) => void;
  api.ask.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const update = await mount();
  update([question()]);
  await waitFor(() => expect(api.ask).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(pendingSeen).toBe(true));
  await act(async () => finish({ ok: true, skipped: true }));
});

it('waits for the room delay and stays quiet when a person answers first', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.ask.mockResolvedValue({ ok: true });
  const update = await mount({ miraProactiveDelay: 5 });
  const asked = question();
  update([asked]);
  await act(async () => vi.advanceTimersByTime(2000));
  expect(api.ask).not.toHaveBeenCalled();
  update([
    asked,
    {
      ...asked,
      id: 'reply-1',
      body: 'TCP is reliable, UDP is not',
      userId: 'user-2',
      accountId: 'account-2',
    },
  ]);
  await act(async () => vi.advanceTimersByTime(5000));
  expect(api.ask).not.toHaveBeenCalled();
});

it('asks after the room delay when nobody answered', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.ask.mockResolvedValue({ ok: true });
  const update = await mount({ miraProactiveDelay: 5 });
  update([question()]);
  await act(async () => vi.advanceTimersByTime(2000));
  expect(api.ask).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTime(3500));
  expect(api.ask).toHaveBeenCalledTimes(1);
});

it('never asks when the room turned typed questions off', async () => {
  const update = await mount({ miraProactiveTyped: false }, false);
  update([question()]);
  await act(async () => undefined);
  expect(api.ask).not.toHaveBeenCalled();
});

it('gates answers on the room’s minimum confidence and strips the line', () => {
  expect(
    gateProactiveAnswer('CONFIDENCE: 82\nOsmosis moves water.', 'balanced')
  ).toEqual({ answer: 'Osmosis moves water.' });
  expect(
    gateProactiveAnswer('CONFIDENCE: 82\nOsmosis moves water.', 'strict')
  ).toEqual({ skip: true });
  expect(gateProactiveAnswer('**Confidence:** 55\nMaybe.', 'relaxed')).toEqual({
    answer: 'Maybe.',
  });
  expect(gateProactiveAnswer('CONFIDENCE: 95\nNO_ANSWER', 'relaxed')).toEqual({
    skip: true,
  });
  expect(gateProactiveAnswer('NO_ANSWER', 'relaxed')).toEqual({ skip: true });
  // An answer without the line counts as balanced.
  expect(gateProactiveAnswer('Osmosis moves water.', 'balanced')).toEqual({
    answer: 'Osmosis moves water.',
  });
  expect(gateProactiveAnswer('Osmosis moves water.', 'strict')).toEqual({
    skip: true,
  });
});

it('words the answer length the room chose', () => {
  const brief = proactiveMiraInstructions({
    confidence: 'balanced',
    length: 'brief',
    language: 'auto',
  });
  expect(brief).toMatch(/one or two short sentences/);
  expect(brief).toMatch(/CONFIDENCE: N/);
  expect(
    proactiveMiraInstructions({
      confidence: 'balanced',
      length: 'detailed',
      language: 'auto',
    })
  ).toMatch(/five bullet points/);
});
