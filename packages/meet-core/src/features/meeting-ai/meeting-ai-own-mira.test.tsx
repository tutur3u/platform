// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { MeetAiSession, MeetAiState } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../apps/meet/messages/vi.json';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  choose: vi.fn(),
  mira: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  readMeetTranscriptConsent: f.read,
  setMeetTranscriptChoice: f.choose,
  draftMeetAiNotes: vi.fn(),
  readRoomMiraConsent: f.mira,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(f.toast, { error: f.toast, message: f.toast }),
}));
vi.mock('./meeting-session-notes', () => ({ MeetingSessionNotes: () => null }));
vi.mock('../../constants/common', () => ({
  TTR_URL: 'https://web.example.test',
}));

import { roomMiraConsentKey } from '../call/components/room-mira-key';
import { useMiraControlHost } from '../call/components/mira-control-request';
import { showMeetingAiFailure } from './failure-toast';
import { MeetingAiPanel } from './meeting-ai-panel';
import { meetingAiRequestFailure } from './request-failure';

const ai = messages.meet.ai;
const roomConsent = {
  available: true,
  version: 'v1',
  choice: null,
  fence: { ready: true, pending: 0, declined: 0, admitted: 1 },
  active: false,
  activeSince: null,
  mode: 'room',
};
// Room Mira is on, but the host's own "Mira for me" is off.
const miraOnSelfOff = {
  available: true,
  version: 'v',
  acceptance: {
    revision: 1,
    acceptorName: 'Host',
    capabilities: ['chat', 'captions', 'notes'],
    acceptedAt: 0,
  },
  choice: null,
  lastChoice: null,
  pausing: false,
  ready: false,
  canAccept: true,
  status: { active: true, included: 0, admitted: 1 },
  boxTickedByDefault: true,
  noticeMode: 'room',
};
const data = (over: Partial<MeetAiState> = {}): MeetAiState => ({
  available: true,
  configured: true,
  canManage: true,
  sessions: [],
  chunks: [],
  model: 'm',
  transcriptionCostUsd: null,
  notesCostUsd: null,
  estimatedCostUsd: null,
  unpricedRequests: null,
  inputTokens: null,
  outputTokens: null,
  ...over,
});
const failedSession: MeetAiSession = {
  id: 's1',
  user_id: 'host',
  created_at: '2026-12-03T09:00:00Z',
  ended_at: '2026-12-03T09:30:00Z',
  notes_started_at: null,
  notes_status: 'failed',
  notes: null,
  notes_cost_usd: null,
};
function hook(over: Record<string, unknown> = {}) {
  return {
    wsId: 'ws',
    meetingId: 'room',
    data: data(),
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
    busy: false,
    phase: null,
    capturing: false,
    captureError: false,
    creditFailure: null,
    modelUnavailable: false,
    recovering: false,
    pendingChunks: 0,
    start: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
    ...over,
  };
}
function ControlHost({ onOpen }: { onOpen: () => void }) {
  useMiraControlHost('room', onOpen);
  return null;
}
function show(value: ReturnType<typeof hook>, extra?: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        {extra}
        <MeetingAiPanel ai={value as never} inCall />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  vi.resetAllMocks();
  f.read.mockResolvedValue(roomConsent);
  f.mira.mockResolvedValue(miraOnSelfOff);
  // A resumed start reaches `start` through the host's Allow.
  f.choose.mockResolvedValue({ ...roomConsent, choice: 'allow' });
});
afterEach(cleanup);

it('opens the Mira control from Start when only the host’s own Mira is off, then starts once it is on', async () => {
  const open = vi.fn();
  const value = hook();
  const client = show(value, <ControlHost onOpen={open} />);
  await vi.waitFor(() =>
    expect(client.getQueryData(roomMiraConsentKey('room'))).toBeTruthy()
  );
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  expect(open).toHaveBeenCalledTimes(1);
  // No Allow the room would refuse, and nothing starts yet.
  expect(f.choose).not.toHaveBeenCalled();
  expect(value.start).not.toHaveBeenCalled();

  f.choose.mockResolvedValue({ ...roomConsent, choice: 'allow' });
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), {
      ...miraOnSelfOff,
      choice: 'on',
      lastChoice: 'on',
    });
  });
  await vi.waitFor(() => expect(value.start).toHaveBeenCalledTimes(1));
  expect(f.choose).toHaveBeenCalledWith('room', 'allow', 'v1', null);
});

it('asks for the host’s own Mira before retrying notes', async () => {
  const open = vi.fn();
  const value = hook({ data: data({ sessions: [failedSession] }) });
  const client = show(value, <ControlHost onOpen={open} />);
  await vi.waitFor(() =>
    expect(client.getQueryData(roomMiraConsentKey('room'))).toBeTruthy()
  );
  // Without a refusal that says so, the card keeps the generic reason.
  expect(screen.getByText(ai.failure_unavailable)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ai.retry_notes }));
  expect(open).toHaveBeenCalledTimes(1);
  expect(value.finish).not.toHaveBeenCalled();
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), {
      ...miraOnSelfOff,
      choice: 'on',
    });
  });
  await vi.waitFor(() => expect(value.finish).toHaveBeenCalledWith('s1'));
});

async function startAndWait(client: QueryClient, label: string = ai.start) {
  await vi.waitFor(() =>
    expect(client.getQueryData(roomMiraConsentKey('room'))).toBeTruthy()
  );
  fireEvent.click(screen.getByRole('button', { name: label }));
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

it('does not start while the host’s own Mira stays off', async () => {
  const value = hook();
  const client = show(value, <ControlHost onOpen={vi.fn()} />);
  await startAndWait(client);
  // A fresh read with the choice still off, and an unrelated room change.
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), { ...miraOnSelfOff });
  });
  await settle();
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), {
      ...miraOnSelfOff,
      status: { active: true, included: 0, admitted: 2 },
    });
  });
  await settle();
  expect(value.start).not.toHaveBeenCalled();
  expect(f.choose).not.toHaveBeenCalled();
});

it('drops a waiting start once two minutes have passed', async () => {
  const value = hook();
  const client = show(value, <ControlHost onOpen={vi.fn()} />);
  await startAndWait(client);
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 2 * 60_000 + 1);
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), {
      ...miraOnSelfOff,
      choice: 'on',
    });
  });
  await settle();
  clock.mockRestore();
  expect(value.start).not.toHaveBeenCalled();
});

it('drops a waiting start when the meeting changes', async () => {
  const value = hook();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (meetingId: string) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ControlHost onOpen={vi.fn()} />
        <MeetingAiPanel ai={{ ...value, meetingId } as never} inCall />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(tree('room'));
  await startAndWait(client);
  view.rerender(tree('other'));
  await vi.waitFor(() => expect(f.mira).toHaveBeenCalledWith('other'));
  await settle();
  act(() => {
    client.setQueryData(roomMiraConsentKey('other'), {
      ...miraOnSelfOff,
      choice: 'on',
    });
  });
  await settle();
  view.rerender(tree('room'));
  act(() => {
    client.setQueryData(roomMiraConsentKey('room'), {
      ...miraOnSelfOff,
      choice: 'on',
    });
  });
  await settle();
  expect(value.start).not.toHaveBeenCalled();
});

it.each([
  ['MIRA_ROOM_CONSENT_REQUIRED', 'failure_mira_self'],
  ['MEET_TRANSCRIPT_CONSENT_REQUIRED', 'failure_transcript_consent'],
] as const)('names the failed card from the %s refusal', async (code, key) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  f.choose.mockResolvedValue({ ...roomConsent, choice: 'allow' });
  // No Mira control mounted, so Start runs and the room refuses it.
  const value = hook({
    data: data({ sessions: [failedSession] }),
    start: vi.fn(async () => {
      throw { status: 409, code };
    }),
  });
  const client = show(value);
  await startAndWait(client, ai.start_again);
  expect(await screen.findByText(ai[key])).toBeTruthy();
  expect(screen.queryByText(ai.failure_unavailable)).toBeNull();
});

it('tells a host whose own Mira is off to turn it on, not to ask everyone', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const t = (key: string) => key;
  showMeetingAiFailure(
    t,
    { status: 409, code: 'MIRA_ROOM_CONSENT_REQUIRED' },
    { on: true, canTurnOn: true, selfOn: false }
  );
  expect(f.toast).toHaveBeenLastCalledWith('failure_mira_self');
  showMeetingAiFailure(
    t,
    { status: 409, code: 'MIRA_ROOM_CONSENT_REQUIRED' },
    { on: true, canTurnOn: true, selfOn: true }
  );
  expect(f.toast).toHaveBeenLastCalledWith('failure_mira_consent');
});

it.each([
  ['MEET_TRANSCRIPT_CONSENT_REQUIRED', 'failure_transcript_consent'],
  ['MEET_SELF_EVIDENCE_REQUIRED', 'failure_transcript_consent'],
  ['MIRA_ROOM_NOTICE_MODE_STALE', 'failure_mira_consent'],
])('maps the room’s %s refusal to a consent reason', (code, key) => {
  expect(meetingAiRequestFailure({ status: 409, code }).key).toBe(key);
});

it('ships the new reasons in English and Vietnamese', () => {
  for (const key of [
    'failure_mira_self',
    'failure_transcript_consent',
  ] as const) {
    expect(viMessages.meet.ai[key]).toBeTruthy();
    expect(viMessages.meet.ai[key]).not.toBe(ai[key]);
  }
});
