/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PostStatusSummary } from './status-summary';
import {
  getPostReviewStageAppearance,
  POST_REVIEW_STAGE_ORDER,
} from './status-meta';
import type { PostEmailStatusSummary } from './types';

const setQueryStateMock = vi.fn();
const queryStateMock = {
  approvalStatus: null,
  cursor: null,
  excludedGroups: [],
  includedGroups: [],
  page: 1,
  pageSize: 10,
  queueStatus: null,
  showAll: null,
  stage: null,
  userId: null,
};

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

vi.mock('nuqs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('nuqs')>();

  return {
    ...actual,
    useQueryStates: () => [queryStateMock, setQueryStateMock],
  };
});

const summary: PostEmailStatusSummary = {
  approvals: {
    approved: 4,
    pending: 2,
    rejected: 1,
    skipped: 0,
  },
  queue: {
    blocked: 0,
    cancelled: 0,
    failed: 0,
    processing: 0,
    queued: 1,
    reconciliation_required: 0,
    sent: 3,
    skipped: 0,
  },
  stages: {
    approved_awaiting_delivery: 4,
    delivery_failed: 0,
    missing_check: 5,
    pending_approval: 2,
    processing: 0,
    queued: 1,
    rejected: 1,
    sent: 3,
    skipped: 0,
    undeliverable: 1,
  },
  total: 17,
};

describe('PostStatusSummary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows delivery progress and announces completion', () => {
    const { rerender } = render(<PostStatusSummary summary={summary} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'delivery_progress_sending:{"sent":3,"total":4}'
    );

    rerender(
      <PostStatusSummary
        summary={{
          ...summary,
          queue: { ...summary.queue, sent: 4, queued: 0 },
        }}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'delivery_progress_complete:{"sent":4,"total":4}'
    );
  });

  it('replaces the current stage when a stage card is clicked', () => {
    render(<PostStatusSummary activeStage="sent" summary={summary} />);

    fireEvent.click(screen.getByText('pending_approval'));

    expect(setQueryStateMock).toHaveBeenCalledWith({
      page: 1,
      showAll: null,
      stage: 'pending_approval',
    });
  });

  it('uses a five-column grid on lg and above', () => {
    const { container } = render(
      <PostStatusSummary activeStage="sent" summary={summary} />
    );

    expect(container.querySelector('.lg\\:grid-cols-5')).not.toBeNull();
  });

  it('clears stage when show all recipients is clicked', () => {
    render(<PostStatusSummary activeStage="queued" summary={summary} />);

    fireEvent.click(screen.getByText('show_all_recipients'));

    expect(setQueryStateMock).toHaveBeenCalledWith({
      page: 1,
      showAll: true,
      stage: null,
    });
  });

  it('restores the default actionable stage when requested', () => {
    render(<PostStatusSummary activeStage="sent" summary={summary} />);

    fireEvent.click(screen.getByText('show_actionable_queue'));

    expect(setQueryStateMock).toHaveBeenCalledWith({
      page: 1,
      showAll: null,
      stage: 'pending_approval',
    });
  });

  it('shows the full total and every stage count on first render with a stage selected', () => {
    // Synthetic scope: the default stage (pending_approval) is selected on
    // open, yet every other card must carry its real count, not 0.
    render(
      <PostStatusSummary activeStage="pending_approval" summary={summary} />
    );

    expect(screen.getByText('17')).toBeInTheDocument();
    for (const stage of POST_REVIEW_STAGE_ORDER) {
      const label = getPostReviewStageAppearance(stage).labelKey;
      expect(
        screen.getByRole('button', {
          name: `${label} ${summary.stages[stage]}`,
        })
      ).toBeInTheDocument();
    }
  });
});
