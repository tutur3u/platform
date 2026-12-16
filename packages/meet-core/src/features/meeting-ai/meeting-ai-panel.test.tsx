// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { MeetAiSession, MeetAiState } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from '@tuturuuu/ui/sonner';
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

import {
  clearMiraEnableRequest,
  registerMiraEnableHost,
  useMiraEnableRequest,
} from '../live-assistant/mira-enable-request';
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
  f.read.mockResolvedValue({ ...consent(true, null), active: false });
  f.choose.mockResolvedValue(consent(true));
  show(value);
  expect(screen.getByText(ai.status_idle_title)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ai.start }));
  await vi.waitFor(() =>
    expect((value as { start: () => void }).start).toHaveBeenCalled()
  );
  expect(f.choose).toHaveBeenCalledWith('room', 'allow', 'v1', null);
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

it('says it waits for audio to close when nobody is left to ask', async () => {
  f.read.mockResolvedValue({
    ...consent(false),
    fence: { ready: false, pending: 0, declined: 0, admitted: 1 },
  });
  show(hook({ data: data({ sessions: [session()] }), capturing: true }));
  expect(await screen.findByText(ai.status_paused_audio_title)).toBeTruthy();
  expect(screen.getByText(ai.status_paused_audio)).toBeTruthy();
  expect(screen.queryByText(/Waiting for 0 people/)).toBeNull();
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

    // The consent notice sits behind the panel's Learn more popover.
    fireEvent.click(screen.getByRole('button', { name: ai.privacy_more }));
    await screen.findByText(mode === 'self' ? ai.self_notice : ai.notice);
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: 'Escape',
    });
    expect(screen.queryByText(ai.self_notes_pickup)).toBeNull();

    fireEvent.keyDown(screen.getByRole('tab', { name: ai.notes }), {
      key: 'Enter',
    });
    if (mode === 'self') {
      expect(await screen.findByText(ai.self_notes_pickup)).toBeTruthy();
    } else {
      expect(await screen.findByText(ai.notes_empty)).toBeTruthy();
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

it('renders the side panel with a status chip, one action and settings behind one icon', async () => {
  const onClose = vi.fn();
  show(hook(), true, {
    onClose,
    settings: <p>{messages.meet.settings.fields.shareNotesAfterMeeting}</p>,
  });
  const region = screen.getByRole('region', { name: ai.title });
  expect(within(region).getByRole('heading', { name: ai.title })).toBeTruthy();
  // The header holds the options icon and close; the body offers a single
  // primary action, and nothing sits in a footer.
  const buttons = within(region)
    .getAllByRole('button')
    .filter((button) => !button.closest('[role="tablist"]'));
  expect(
    buttons.map(
      (button) => button.getAttribute('aria-label') ?? button.textContent
    )
  ).toEqual([ai.panel_options, messages.meet.call.close_panel, ai.start_short]);
  expect(region.querySelector('footer')).toBeNull();
  expect(
    screen.queryByText(messages.meet.settings.fields.shareNotesAfterMeeting)
  ).toBeNull();
  fireEvent.click(
    within(region).getByRole('button', { name: ai.panel_options })
  );
  expect(
    await screen.findByText(
      messages.meet.settings.fields.shareNotesAfterMeeting
    )
  ).toBeTruthy();
  expect(screen.getByText(ai.notice)).toBeTruthy();
  fireEvent.click(
    within(region).getByRole('button', {
      name: messages.meet.call.close_panel,
    })
  );
  expect(onClose).toHaveBeenCalled();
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

it('tabs the transcript and notes, with an empty notes state', async () => {
  show(hook());
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    ai.transcript_tab,
    ai.notes,
  ]);
  fireEvent.keyDown(screen.getByRole('tab', { name: ai.notes }), {
    key: 'Enter',
  });
  expect(await screen.findByText(ai.summary_empty_title)).toBeTruthy();
  expect(screen.getByText(ai.notes_empty)).toBeTruthy();
});

const roomMiraOff = {
  available: true,
  version: 'v',
  acceptance: null,
  choice: null,
  lastChoice: null,
  pausing: false,
  ready: false,
  canAccept: true,
  status: { active: false, included: 0, admitted: 1 },
  boxTickedByDefault: true,
};
function readRequest() {
  let request: ReturnType<typeof useMiraEnableRequest> = null;
  function Probe() {
    request = useMiraEnableRequest();
    return null;
  }
  render(<Probe />);
  return request as {
    reason: string;
    onEnabled: () => Promise<unknown>;
  } | null;
}

it('opens the Mira dialog from Start in a per-speaker meeting, then starts', async () => {
  const release = registerMiraEnableHost();
  try {
    f.read.mockResolvedValue({ ...consent(true), mode: 'self', session: null });
    f.mira.mockResolvedValue({ ...roomMiraOff, noticeMode: 'self' });
    const value = hook() as unknown as { start: ReturnType<typeof vi.fn> };
    show(value as never);
    expect(await screen.findByText(ai.status_idle_mira_off)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ai.start }));
    const request = readRequest();
    expect(request).toMatchObject({ reason: 'room' });
    // Nothing starts until the dialog has turned Mira on.
    expect(value.start).not.toHaveBeenCalled();
    await request?.onEnabled();
    expect(value.start).toHaveBeenCalledTimes(1);
  } finally {
    clearMiraEnableRequest();
    release();
  }
});

it('starts a room-capture transcript without asking to turn Mira on', async () => {
  const release = registerMiraEnableHost();
  try {
    f.read.mockResolvedValue({ ...consent(true), mode: 'room' });
    f.mira.mockResolvedValue({ ...roomMiraOff, noticeMode: 'room' });
    const value = hook() as unknown as { start: ReturnType<typeof vi.fn> };
    show(value as never);
    await vi.waitFor(() => expect(f.mira).toHaveBeenCalled());
    expect(screen.queryByText(ai.status_idle_mira_off)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ai.start }));
    await vi.waitFor(() => expect(value.start).toHaveBeenCalledTimes(1));
    expect(readRequest()).toBeNull();
  } finally {
    clearMiraEnableRequest();
    release();
  }
});

it.each(['MIRA_ROOM_CONSENT_REQUIRED', 'MEET_SELF_MIRA_REQUIRED'])(
  'opens the Mira dialog when the server refuses Start with %s',
  async (code) => {
    const release = registerMiraEnableHost();
    try {
      f.read.mockResolvedValue({ ...consent(true), mode: 'room' });
      f.mira.mockResolvedValue({ ...roomMiraOff, noticeMode: 'room' });
      const value = hook({
        start: vi.fn(async () => {
          throw Object.assign(new Error('Synthetic refusal'), {
            status: 409,
            code,
          });
        }),
      }) as unknown as { start: ReturnType<typeof vi.fn> };
      show(value as never);
      await vi.waitFor(() => expect(f.mira).toHaveBeenCalled());
      // Let the room view resolve before Start.
      // Query results reach React on a later tick.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      fireEvent.click(screen.getByRole('button', { name: ai.start }));
      await vi.waitFor(() => expect(value.start).toHaveBeenCalled());
      await act(async () => {});
      expect(readRequest()).toMatchObject({ reason: 'room' });
    } finally {
      clearMiraEnableRequest();
      release();
    }
  }
);

it.each([
  ['finish', () => session(), (name: typeof ai) => name.finish],
  [
    'retry',
    () => session({ ended_at: '2026-11-23T09:30:00Z', notes_status: 'failed' }),
    (name: typeof ai) => name.retry_notes,
  ],
] as const)(
  'shows the model fallback notice when %s notes used the automatic model',
  async (_label, current, button) => {
    const info = vi.spyOn(toast, 'info');
    f.read.mockResolvedValue(consent(true));
    const value = hook({
      data: data({ sessions: [current()] }),
      capturing: current().ended_at === null,
      finish: vi.fn(async () => ({ notices: ['model_fallback_used'] })),
    });
    show(value);
    fireEvent.click(screen.getByRole('button', { name: button(ai) }));
    await vi.waitFor(() =>
      expect(info).toHaveBeenCalledWith(
        messages.meet.ai_settings.fallback_used,
        expect.objectContaining({ id: 'model_fallback_used' })
      )
    );
    info.mockRestore();
  }
);

it('lets the host stop an active transcript after availability is disabled', async () => {
  f.mira.mockResolvedValue({ available: false });
  const finish = vi.fn(async () => {});
  show(
    hook({
      data: data({ available: false, sessions: [session()] }),
      finish,
    })
  );
  fireEvent.click(screen.getByRole('button', { name: ai.finish }));
  await waitFor(() => expect(finish).toHaveBeenCalledWith('s1'));
  expect(screen.queryByRole('button', { name: ai.start })).toBeNull();
});

it('shows one recovery action after audio is lost even while later uploads retry', () => {
  const retryTranscription = vi.fn(async () => {});
  show(
    hook({
      data: data({ sessions: [session()] }),
      recovering: true,
      pendingChunks: 4,
      captureError: true,
      retryTranscription,
    })
  );
  expect(screen.queryByText(/Retrying transcription/)).toBeNull();
  expect(screen.getByText(ai.partial)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: ai.retry_transcription }));
  expect(retryTranscription).toHaveBeenCalledOnce();
});

it.each([{ isFetching: true }, { retryBlocked: true }])(
  'disables manual transcription retry while busy or cooling down (%o)',
  (busy) => {
    const retryTranscription = vi.fn(async () => {});
    show(
      hook({
        data: data({ sessions: [session()] }),
        captureError: true,
        retryTranscription,
        ...busy,
      })
    );
    const button = screen.getByRole<HTMLButtonElement>('button', {
      name: ai.retry_transcription,
    });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(retryTranscription).not.toHaveBeenCalled();
  }
);
