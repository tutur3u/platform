// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import type { MeetAiSession, MeetAiState } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';

const f = vi.hoisted(() => ({
  read: vi.fn(),
  choose: vi.fn(),
  draft: vi.fn(),
  mira: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  readMeetTranscriptConsent: f.read,
  setMeetTranscriptChoice: f.choose,
  draftMeetAiNotes: f.draft,
  readRoomMiraConsent: f.mira,
}));
vi.mock('./meeting-session-notes', () => ({ MeetingSessionNotes: () => null }));
// The billing link uses the configured platform origin.
vi.mock('../../constants/common', () => ({
  TTR_URL: 'https://web.example.test',
}));

import { MeetingAiPanel } from './meeting-ai-panel';
import {
  holdSelfCapture,
  isSelfCaptureHeld,
  resetSelfCaptureFlags,
} from './self-hold';

const ai = messages.meet.ai;
const session = (over: Partial<MeetAiSession> = {}): MeetAiSession => ({
  id: 's1',
  user_id: 'host',
  created_at: '2026-11-23T09:00:00Z',
  ended_at: null,
  notes_started_at: null,
  notes_status: 'pending',
  notes: null,
  notes_cost_usd: null,
  ...over,
});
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
const consent = (ready: boolean, choice: 'allow' | null = 'allow') => ({
  available: true,
  version: 'v1',
  choice,
  fence: {
    ready,
    pending: ready ? 0 : 2,
    declined: ready ? 0 : 1,
    admitted: 3,
  },
  active: true,
  activeSince: 1,
});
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
  } as never;
}
function show(
  value: never,
  inCall = true,
  panel?: { onClose: () => void; settings?: ReactNode }
) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetingAiPanel
          ai={value}
          inCall={inCall}
          onClose={panel?.onClose}
          settings={panel?.settings}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  f.read.mockResolvedValue(consent(true, null));
});
afterEach(cleanup);

it('records the host’s own Allow before starting, even before the notice loads', async () => {
  const value = hook();
  f.choose.mockResolvedValue(consent(true));
  show(value);
  expect(screen.getByText(ai.status_idle_title)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  await vi.waitFor(() =>
    expect((value as { start: () => void }).start).toHaveBeenCalled()
  );
  expect(f.choose).toHaveBeenCalledWith('room', 'allow', 'v1');
});

it('shows a live transcript with the stop action', async () => {
  f.read.mockResolvedValue(consent(true));
  show(hook({ data: data({ sessions: [session()] }), capturing: true }));
  expect(await screen.findByText(ai.capturing)).toBeTruthy();
  expect(screen.getByText(ai.transcript_listening)).toBeTruthy();
  expect(screen.getByRole('button', { name: ai.finish })).toBeTruthy();
});

it('pauses for consent and says how many people it waits for', async () => {
  f.read.mockResolvedValue(consent(false));
  show(hook({ data: data({ sessions: [session()] }), capturing: true }));
  expect(await screen.findByText(ai.status_paused_title)).toBeTruthy();
  expect(
    screen.getByText(
      'Waiting for 2 people to allow the transcript. Audio heard until then is discarded, not saved or sent.'
    )
  ).toBeTruthy();
  expect(screen.getByText('1 person declined.')).toBeTruthy();
});

it('offers notes recovery after a failed run', () => {
  const value = hook({
    data: data({
      sessions: [
        session({
          ended_at: '2026-11-23T09:30:00Z',
          notes_status: 'failed',
        }),
      ],
    }),
  });
  show(value);
  expect(screen.getByText(ai.status_failed_title)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ai.retry_notes }));
  expect((value as { finish: () => void }).finish).toHaveBeenCalledWith('s1');
});

it('explains an off switch without transcript controls', () => {
  show(
    hook({ data: data({ available: false, unavailableReason: 'disabled' }) })
  );
  expect(screen.getByText(ai.off_disabled)).toBeTruthy();
  expect(screen.queryByRole('button', { name: ai.start })).toBeNull();
  expect(screen.queryByText(ai.transcript)).toBeNull();
});

it('lets a notes reader follow without host controls', () => {
  show(hook({ data: data({ canManage: false }) }), false);
  expect(screen.getByText(ai.status_idle_reader)).toBeTruthy();
  expect(screen.queryByRole('button', { name: ai.start })).toBeNull();
});

it('reads the room again after the host starts or stops a session', async () => {
  f.read.mockResolvedValue(consent(true));
  f.choose.mockResolvedValue(consent(true));
  const value = hook() as never;
  show(value);
  await vi.waitFor(() => expect(f.read).toHaveBeenCalled());
  const reads = f.read.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  await vi.waitFor(() =>
    expect(f.read.mock.calls.length).toBeGreaterThan(reads)
  );
  cleanup();
  const running = hook({
    data: data({ sessions: [session()] }),
    capturing: true,
  });
  show(running as never);
  await vi.waitFor(() => expect(f.read).toHaveBeenCalled());
  const before = f.read.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: ai.finish }));
  await vi.waitFor(() =>
    expect(f.read.mock.calls.length).toBeGreaterThan(before)
  );
});

it.each(['self', 'room'] as const)(
  'shows the microphone pickup notice only in per-speaker notes (%s)',
  async (mode) => {
    f.read.mockResolvedValue({
      ...consent(true),
      mode,
      session: null,
    });
    show(hook());

    await screen.findByText(mode === 'self' ? ai.self_notice : ai.notice);
    expect(screen.queryByText(ai.self_notes_pickup)).toBeNull();

    fireEvent.keyDown(screen.getByRole('tab', { name: ai.notes }), {
      key: 'Enter',
    });
    if (mode === 'self') {
      expect(await screen.findByText(ai.self_notes_pickup)).toBeTruthy();
    } else {
      expect(await screen.findByText(ai.notes_idle)).toBeTruthy();
      expect(screen.queryByText(ai.self_notes_pickup)).toBeNull();
    }
  }
);

it('never allows on the host’s behalf when a fresh read says per-speaker', async () => {
  resetSelfCaptureFlags('room');
  // The cached view says room capture; the room has moved to per-speaker.
  f.read
    .mockResolvedValueOnce({ ...consent(true, null), mode: 'room' })
    .mockResolvedValue({
      ...consent(true, null),
      mode: 'self',
      session: null,
    });
  holdSelfCapture('room');
  const value = hook();
  show(value as never);
  await vi.waitFor(() => expect(f.read).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  await vi.waitFor(() =>
    expect((value as { start: () => void }).start).toHaveBeenCalled()
  );
  expect(f.read.mock.calls.length).toBeGreaterThan(1);
  expect(f.choose).not.toHaveBeenCalled();
  expect(isSelfCaptureHeld('room')).toBe(true);
  resetSelfCaptureFlags('room');
});

it('(gap d) tells the host the plan lacks transcription after a 402, with a billing link and no "Notes ready"', () => {
  // The refusal stopped capture and finished the session with empty notes.
  show(
    hook({
      creditFailure: 'credits_model_not_on_plan',
      data: data({
        sessions: [
          session({
            ended_at: '2026-11-23T09:30:00Z',
            notes_status: 'completed',
          }),
        ],
      }),
    })
  );
  expect(screen.getByText(ai.credits_stopped)).toBeTruthy();
  expect(screen.getByText(ai.credits_model_not_on_plan)).toBeTruthy();
  expect(ai.credits_model_not_on_plan).toMatch(/plan.*transcription/);
  expect(screen.queryByText(ai.status_ready_title)).toBeNull();
  const link = screen.getByRole('link', { name: ai.credits_billing });
  expect(link.getAttribute('href')).toBe('https://web.example.test/ws/billing');
  // The host can start again once the plan changes.
  expect(screen.getByRole('button', { name: ai.start_again })).toBeTruthy();
});

it('(gap d) offers the billing link only for a plan refusal', () => {
  // Exhausted credits stop a running session; only a plan refusal links to
  // billing.
  show(
    hook({
      creditFailure: 'credits_exhausted',
      data: data({ sessions: [session()] }),
    })
  );
  expect(screen.getByText(ai.credits_exhausted)).toBeTruthy();
  expect(screen.queryByRole('link', { name: ai.credits_billing })).toBeNull();
});

it('(gap d) ships the plan message and billing link in Vietnamese too', async () => {
  const vi_messages = (
    await import('../../../../../apps/meet/messages/vi.json')
  ).default.meet.ai;
  expect(vi_messages.credits_billing).toBeTruthy();
  expect(vi_messages.credits_model_not_on_plan).not.toBe(
    ai.credits_model_not_on_plan
  );
});

it('sends no host Allow while the host’s Mira on is for the other notice', async () => {
  f.read.mockResolvedValue({ ...consent(true, null), mode: 'room' });
  f.mira.mockResolvedValue({
    available: true,
    version: 'v',
    acceptance: {
      revision: 1,
      acceptorName: 'Lan',
      capabilities: ['chat'],
      acceptedAt: 0,
    },
    choice: 'on',
    lastChoice: 'on',
    pausing: false,
    ready: true,
    canAccept: true,
    status: { active: true, included: 1, admitted: 2 },
    boxTickedByDefault: true,
    noticeMode: 'room',
    noticeStale: true,
  });
  const value = hook();
  show(value as never);
  await vi.waitFor(() => expect(f.mira).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 30));
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  await vi.waitFor(() =>
    expect((value as { start: () => void }).start).toHaveBeenCalled()
  );
  expect(f.choose).not.toHaveBeenCalled();
});

const pill = () =>
  document.querySelector('[data-slot="badge"]')?.textContent ?? null;
it.each([
  ['off', () => hook(), consent(true, null), ai.pill_off],
  [
    'live',
    () => hook({ data: data({ sessions: [session()] }), capturing: true }),
    consent(true),
    ai.pill_live,
  ],
  [
    'paused',
    () => hook({ data: data({ sessions: [session()] }), capturing: true }),
    consent(false),
    ai.pill_paused,
  ],
] as const)('shows the %s status pill', async (_kind, value, read, label) => {
  f.read.mockResolvedValue(read);
  show(value() as never);
  await vi.waitFor(() => expect(pill()).toBe(label));
});

it('renders the side panel with one action, a settings row and a consent footer', async () => {
  const onClose = vi.fn();
  show(hook(), true, {
    onClose,
    settings: <p>{messages.meet.call.share_ended_notes}</p>,
  });
  const region = screen.getByRole('region', { name: ai.title });
  expect(within(region).getByRole('heading', { name: ai.title })).toBeTruthy();
  // The close button is the header's only icon action; the body offers a
  // single primary action.
  const buttons = within(region)
    .getAllByRole('button')
    .filter((button) => !button.closest('[role="tablist"]'));
  expect(
    buttons.map(
      (button) => button.getAttribute('aria-label') ?? button.textContent
    )
  ).toEqual([messages.meet.call.close_panel, ai.start]);
  fireEvent.click(
    within(region).getByRole('button', {
      name: messages.meet.call.close_panel,
    })
  );
  expect(onClose).toHaveBeenCalled();
  const footer = region.querySelector('footer');
  expect(footer?.textContent).toContain(messages.meet.call.share_ended_notes);
  expect(
    await within(footer as HTMLElement).findByText(ai.notice)
  ).toBeTruthy();
});

it('shows a credit refusal as an alert with its billing step', () => {
  show(
    hook({
      creditFailure: 'credits_model_not_on_plan',
      data: data({
        sessions: [
          session({ ended_at: '2026-11-23T09:30:00Z', notes_status: 'failed' }),
        ],
      }),
    })
  );
  const alert = screen.getByRole('alert');
  expect(within(alert).getByText(ai.credits_stopped)).toBeTruthy();
  expect(
    within(alert).getByRole('link', { name: ai.credits_billing })
  ).toBeTruthy();
  // Starting again is the panel's action, outside the alert.
  expect(
    within(alert).queryByRole('button', { name: ai.start_again })
  ).toBeNull();
  expect(screen.getByRole('button', { name: ai.start_again })).toBeTruthy();
});

it('tabs the transcript, notes and summary, with an empty summary state', async () => {
  show(hook());
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    ai.transcript,
    ai.notes,
    ai.summary,
  ]);
  fireEvent.keyDown(screen.getByRole('tab', { name: ai.summary }), {
    key: 'Enter',
  });
  expect(await screen.findByText(ai.summary_empty_title)).toBeTruthy();
  expect(screen.getByText(ai.notes_empty)).toBeTruthy();
});
