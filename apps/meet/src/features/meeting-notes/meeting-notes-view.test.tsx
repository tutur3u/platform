// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { MeetAiState } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { MeetingNotesView } from './meeting-notes-view';

const mocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  followups: vi.fn((_props: Record<string, unknown>) => null),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('@/features/meeting-ai/meeting-followups', () => ({
  MeetingFollowups: mocks.followups,
}));

const speaker = (displayName: string) => ({
  accountId: displayName,
  displayName,
  kind: 'microphone' as const,
});
const state: MeetAiState = {
  configured: true,
  canManage: false,
  model: 'test',
  transcriptionCostUsd: null,
  notesCostUsd: null,
  estimatedCostUsd: null,
  unpricedRequests: null,
  inputTokens: null,
  outputTokens: null,
  sessions: [
    {
      id: 'session-1',
      user_id: 'host',
      created_at: '2026-10-30T01:00:00Z',
      ended_at: '2026-10-30T02:00:00Z',
      notes_started_at: null,
      notes_status: 'completed',
      notes_cost_usd: null,
      notes: {
        incomplete: false,
        summary: 'The team agreed on the launch plan.',
        decisions: ['Launch on Friday'],
        actionItems: [
          { task: 'Draft the release note', owner: 'Bob', dueDate: null },
        ],
        openQuestions: ['Who owns QA?'],
        calendarSuggestions: [
          {
            title: 'Launch review',
            evidence: 'review the launch on Thursday afternoon',
            timeText: 'Thursday',
            startLocal: null,
            endLocal: null,
            timezone: null,
          },
          {
            title: 'Missing',
            evidence: 'a sentence nobody said aloud',
            timeText: null,
            startLocal: null,
            endLocal: null,
            timezone: null,
          },
        ],
      },
    },
  ],
  chunks: [
    {
      id: 'c0',
      sequence: 0,
      start_seconds: 0,
      duration_seconds: 30,
      status: 'completed',
      transcript: 'Let us launch on Friday',
      speaker: speaker('Alice'),
      cost_usd: null,
    },
    {
      id: 'c1',
      sequence: 1,
      start_seconds: 75,
      duration_seconds: 30,
      status: 'completed',
      transcript: 'We should review the launch on Thursday afternoon',
      speaker: speaker('Bob'),
      cost_usd: null,
    },
  ],
};

function renderView(
  overrides: Partial<Parameters<typeof MeetingNotesView>[0]>
) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingNotesView
        wsId="ws"
        meetingId="meeting"
        title="Launch sync"
        data={state}
        isLoading={false}
        error={null}
        {...overrides}
      />
    </NextIntlClientProvider>
  );
}
const openTab = (name: string) =>
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

it('shows summary, decisions, action items, questions and follow-ups', () => {
  renderView({});
  expect(screen.getByText('The team agreed on the launch plan.')).toBeTruthy();
  expect(screen.getByText('Launch on Friday')).toBeTruthy();
  expect(screen.getByText('Draft the release note · Owner: Bob')).toBeTruthy();
  expect(screen.getByText('Who owns QA?')).toBeTruthy();
  expect(mocks.followups.mock.calls[0]?.[0]).toMatchObject({
    wsId: 'ws',
    meetingId: 'meeting',
  });
  expect(screen.getByText('Not found in transcript')).toBeTruthy();
});

it('jumps from an evidence quote to the matching transcript line', async () => {
  renderView({});
  fireEvent.click(screen.getByRole('button', { name: 'Show in transcript' }));
  const list = await screen.findByRole('list', { name: 'Transcript' });
  const focused = list.querySelector('[data-focused]');
  expect(focused?.textContent).toContain(
    'We should review the launch on Thursday afternoon'
  );
  expect(focused?.textContent).toContain('1:15');
  await waitFor(() => expect(document.activeElement).toBe(focused));
});

it('focuses the folded silence row when an evidence quote points inside it', async () => {
  const session = state.sessions[0]!;
  const notes = session.notes!;
  const silence = '[Không có lời nói nghe được]';
  const suggestion = { ...notes.calendarSuggestions![0]!, evidence: silence };
  renderView({
    accountId: 'silence-quote-viewer',
    data: {
      ...state,
      sessions: [
        { ...session, notes: { ...notes, calendarSuggestions: [suggestion] } },
      ],
      chunks: [
        ...state.chunks,
        {
          ...state.chunks[1]!,
          id: 'silence-start',
          sequence: 2,
          start_seconds: 110,
          transcript: '[No audible speech]',
        },
        {
          ...state.chunks[1]!,
          id: 'silence-quote',
          sequence: 3,
          start_seconds: 120,
          transcript: silence,
        },
      ],
    },
  });
  openTab('Transcript');
  fireEvent.click(
    await screen.findByRole('switch', { name: messages.meet.ai.noise_hide })
  );
  openTab('Notes');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Show in transcript' })
  );
  const row = (await screen.findByText(/No speech detected/)).closest('li');
  expect(row?.textContent).toContain('1:50');
  expect(row?.textContent).toContain('until 2:00');
  expect(row?.hasAttribute('data-focused')).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(row));
});

it('searches transcript lines and reports the match count', async () => {
  renderView({});
  openTab('Transcript');
  const search = await screen.findByRole('searchbox', {
    name: 'Search the transcript',
  });
  fireEvent.change(search, { target: { value: 'THURSDAY' } });
  const list = screen.getByRole('list', { name: 'Transcript' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toBe('1 matching line');
  fireEvent.change(search, { target: { value: 'nothing like this' } });
  expect(screen.getByRole('status').textContent).toBe('No matching lines');
});

it('copies and exports the full transcript', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  let exported: Blob | undefined;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    exported = blob;
    return 'blob:transcript';
  });
  URL.revokeObjectURL = vi.fn();
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('launch-sync-transcript.md');
    });
  renderView({});
  openTab('Transcript');
  fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  expect(writeText).toHaveBeenCalledWith(
    '[0:00] Alice: Let us launch on Friday\n[1:15] Bob: We should review the launch on Thursday afternoon'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Export .md' }));
  expect(click).toHaveBeenCalledTimes(1);
  expect(await exported?.text()).toContain(
    '**[1:15] Bob:** We should review the launch on Thursday afternoon'
  );
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:transcript');
  click.mockRestore();
});

it('renders loading, error and empty states without transcript content', () => {
  const { rerender } = renderView({ data: undefined, isLoading: true });
  expect(screen.getByRole('status').textContent).toBe(
    'Loading notes and transcript…'
  );
  rerender(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingNotesView
        wsId="ws"
        meetingId="meeting"
        title="Launch sync"
        data={undefined}
        isLoading={false}
        error={new Error('forbidden')}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByRole('alert').textContent).toContain('unavailable');
  expect(screen.queryByRole('tab')).toBeNull();
  cleanup();
  renderView({ data: { ...state, sessions: [], chunks: [] } });
  expect(
    screen.getByText('No notes yet. Notes appear after transcription stops.')
  ).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
});

it('shows tabs only when both notes and a transcript exist', () => {
  renderView({});
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  cleanup();
  renderView({ data: { ...state, chunks: [] } });
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.getByText('The team agreed on the launch plan.')).toBeTruthy();
  cleanup();
  renderView({ data: { ...state, sessions: [] } });
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByText('No transcript yet.')).toBeNull();
});

it('shows failed windows inline and hides silence on the detail transcript', async () => {
  renderView({
    accountId: 'gap-viewer',
    data: {
      ...state,
      chunks: [
        ...state.chunks,
        {
          id: 'bad',
          sequence: 2,
          start_seconds: 120,
          duration_seconds: 10,
          status: 'failed',
          transcript: null,
          cost_usd: null,
        },
        {
          id: 'quiet',
          sequence: 3,
          start_seconds: 140,
          duration_seconds: 10,
          status: 'completed',
          transcript: null,
          cost_usd: null,
        },
        {
          id: 'quiet-vi',
          sequence: 4,
          start_seconds: 150,
          duration_seconds: 10,
          status: 'completed',
          transcript: '[Không có lời nói nghe được]',
          cost_usd: null,
        },
        {
          id: 'quiet-en',
          sequence: 5,
          start_seconds: 160,
          duration_seconds: 10,
          status: 'completed',
          transcript: '[No audible speech]',
          cost_usd: null,
        },
        {
          id: 'later-gap',
          sequence: 6,
          start_seconds: 170,
          duration_seconds: 10,
          status: 'failed',
          transcript: null,
          cost_usd: null,
        },
        {
          id: 'quiet-after-gap',
          sequence: 7,
          start_seconds: 180,
          duration_seconds: 10,
          status: 'completed',
          transcript: null,
          cost_usd: null,
        },
      ],
    },
  });
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Transcript' }), {
    button: 0,
  });
  const gaps = await screen.findAllByText(
    messages.meet.notes_page.line_missing
  );
  expect(gaps).toHaveLength(2);
  expect(gaps[0]?.closest('li')?.textContent).not.toContain(
    messages.meet.notes_page.speaker_unknown
  );
  const hide = screen.getByRole('switch', {
    name: messages.meet.ai.noise_hide,
  });
  expect(hide.getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByText(messages.meet.notes_page.line_silence)).toBeNull();
  fireEvent.click(hide);
  const quiet = screen.getAllByText(/No speech detected/);
  expect(quiet).toHaveLength(2);
  expect(quiet[0]?.closest('li')?.textContent).toContain('2:20');
  expect(quiet[0]?.textContent).toContain('until 2:40');
  expect(quiet[1]?.closest('li')?.textContent).toContain('3:00');
  const list = screen.getByRole('list', { name: 'Transcript' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(6);
});
