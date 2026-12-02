// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ActivityResultsPanel } from './activity-results-panel';

const api = vi.hoisted(() => ({ load: vi.fn(), act: vi.fn(), draft: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-call-results', () => ({
  getMeetActivityResults: api.load,
  postMeetActivityResultAction: api.act,
  draftMeetActivityResultFeedback: api.draft,
}));
vi.mock('@tuturuuu/ui/chart-bars', () => ({
  ChartBars: ({ label }: { label: string }) => (
    <div role="img" aria-label={label} />
  ),
}));

const MEETING = '00000000-0000-4000-8000-0000000000b1';
const ATTEMPT = '00000000-0000-4000-8000-0000000000a1';
const RESULT = '00000000-0000-4000-8000-0000000000c1';

const attempt = {
  id: ATTEMPT,
  attempt_id: '00000000-0000-4000-8000-0000000000e1',
  activity_instance_id: null,
  activity_kind: 'live-assessment',
  title: 'Explain osmosis',
  item_count: 1,
  finalized_at: '2026-12-03T01:00:00Z',
  released_at: null,
  released_by: null,
  created_at: '2026-12-03T00:50:00Z',
};
const result = {
  id: RESULT,
  attempt_ref: ATTEMPT,
  item_id: '00000000-0000-4000-8000-0000000000d1',
  item_position: 0,
  item_kind: 'short',
  item_prompt: 'Why does water move?',
  participant_alias: '00000000-0000-4000-8000-000000000201',
  account_id: null,
  participant_name: 'Bao Tran',
  answer: 'From more water to less',
  choice: null,
  correct: null,
  revision: 2,
  score: null,
  feedback: null,
  graded_by: null,
  graded_at: null,
  released_at: null,
  ai_feedback: 'Name the membrane.',
  ai_feedback_revision: 2,
  ai_feedback_generated_at: '2026-12-03T01:05:00Z',
};

const TEACH = 'https://teach.tuturuuu.com/acme/reports';

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ActivityResultsPanel meetingId={MEETING} teachHref={TEACH} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  api.load.mockReset();
  api.act.mockReset();
  api.draft.mockReset();
});

describe('ActivityResultsPanel', () => {
  it('renders nothing for a learner without released results', async () => {
    api.load.mockResolvedValue({
      role: 'participant',
      attempts: [],
      results: [],
    });
    const { container } = mount();
    await waitFor(() => expect(api.load).toHaveBeenCalledWith(MEETING));
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('renders nothing when the meeting is not readable', async () => {
    api.load.mockRejectedValue(new InternalApiError('Forbidden', 403));
    const { container } = mount();
    await waitFor(() => expect(api.load).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('offers a retry when the service fails', async () => {
    api.load.mockRejectedValue(new InternalApiError('Down', 503));
    mount();
    const retry = await screen.findByRole(
      'button',
      { name: 'Try again' },
      { timeout: 3000 }
    );
    expect(api.load).toHaveBeenCalledTimes(2);
    api.load.mockResolvedValue({ role: 'manager', attempts: [], results: [] });
    fireEvent.click(retry);
    expect(await screen.findByText('No results yet')).toBeTruthy();
  });

  it('shows a learner only their released answers and marks', async () => {
    api.load.mockResolvedValue({
      role: 'participant',
      attempts: [{ ...attempt, released_at: '2026-12-03T02:00:00Z' }],
      results: [
        {
          ...result,
          score: 80,
          feedback: 'Good',
          graded_at: '2026-12-03T01:30:00Z',
          released_at: '2026-12-03T02:00:00Z',
        },
      ],
    });
    mount();
    expect(
      await screen.findByRole('heading', { name: 'My results' })
    ).toBeTruthy();
    expect(screen.getAllByText('80%').length).toBeGreaterThan(0);
    expect(screen.getByText('Good')).toBeTruthy();
    expect(screen.queryByText('Name the membrane.')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Release results' })
    ).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open in Teach' })).toBeNull();
  });

  it('lets a host mark an answer against the revision they read', async () => {
    api.load.mockResolvedValue({
      role: 'manager',
      attempts: [attempt],
      results: [result],
    });
    api.act.mockResolvedValue({
      role: 'manager',
      attempts: [attempt],
      results: [
        {
          ...result,
          score: 75,
          feedback: 'Name the membrane.',
          graded_at: 'x',
        },
      ],
    });
    mount();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Results' }), {
      button: 0,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Bao Tran' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Use AI draft' })
    );
    fireEvent.change(screen.getByLabelText('Score'), {
      target: { value: '75' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save mark' }));
    await waitFor(() =>
      expect(api.act).toHaveBeenCalledWith(MEETING, {
        action: 'grade',
        resultId: RESULT,
        revision: 2,
        score: 75,
        feedback: 'Name the membrane.',
      })
    );
  });

  it('asks for an AI draft only when the host clicks', async () => {
    const plain = { ...result, ai_feedback: null, ai_feedback_revision: null };
    api.load.mockResolvedValue({
      role: 'manager',
      attempts: [attempt],
      results: [plain],
    });
    api.draft.mockResolvedValue({
      role: 'manager',
      attempts: [attempt],
      results: [result],
    });
    mount();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Results' }), {
      button: 0,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Bao Tran' }));
    expect(api.draft).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole('button', { name: 'Draft with AI' })
    );
    await waitFor(() =>
      expect(api.draft).toHaveBeenCalledWith(
        MEETING,
        { resultId: RESULT, locale: 'en' },
        expect.any(String)
      )
    );
    expect(
      await screen.findByRole('button', { name: 'Use AI draft' })
    ).toBeTruthy();
  });

  it('releases a sealed activity from the overview', async () => {
    api.load.mockResolvedValue({
      role: 'manager',
      attempts: [attempt],
      results: [result],
    });
    api.act.mockResolvedValue({
      role: 'manager',
      attempts: [{ ...attempt, released_at: '2026-12-03T02:00:00Z' }],
      results: [result],
    });
    mount();
    expect(
      (await screen.findByRole('link', { name: 'Open in Teach' })).getAttribute(
        'href'
      )
    ).toBe(TEACH);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Release results' })
    );
    await waitFor(() =>
      expect(api.act).toHaveBeenCalledWith(MEETING, {
        action: 'release',
        attemptRef: ATTEMPT,
        released: true,
      })
    );
    expect(
      await screen.findByRole('button', { name: 'Withdraw' })
    ).toBeTruthy();
  });
});
