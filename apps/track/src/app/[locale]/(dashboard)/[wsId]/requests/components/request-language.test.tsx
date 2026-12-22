import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import type { ExtendedTimeTrackingRequest } from '../page';
import { type Activity, ActivityTimeline } from './activity-timeline';
import { ApprovalStatusCard } from './approval-status-card';
import { CommentItem } from './comment-item';
import { RequestViewMode } from './request-view-mode';
import { UserInfoCard } from './user-info-card';

vi.mock('../hooks/use-request-mutations', () => ({
  useDeleteComment: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateComment: () => ({ isPending: false, mutate: vi.fn() }),
}));

const messages = { en, vi: viMessages };
type Language = keyof typeof messages;

// Built from local parts, so the expected text holds in any time zone.
const now = new Date(2026, 2, 5, 14, 7);
const start = new Date(2026, 2, 5, 8, 30);
const day = { en: 'Mar 5, 2026', vi: '5 thg 3, 2026' };
const nowTime = { en: '2:07 PM', vi: '14:07' };
const startTime = { en: '8:30 AM', vi: '8:30' };

const request: ExtendedTimeTrackingRequest = {
  approval_status: 'PENDING',
  approved_at: null,
  approved_by: null,
  category: null,
  category_id: null,
  created_at: now.toISOString(),
  description: null,
  end_time: now.toISOString(),
  id: 'request-1',
  images: null,
  needs_info_reason: null,
  needs_info_requested_at: null,
  needs_info_requested_by: null,
  rejected_at: null,
  rejected_by: null,
  rejection_reason: null,
  start_time: start.toISOString(),
  task: null,
  task_id: null,
  title: 'Forgotten session',
  updated_at: now.toISOString(),
  user: null,
  user_id: 'user-1',
  workspace_id: 'ws-1',
};

const reviewer = { display_name: 'Lan', id: 'user-2' };

function renderIn(language: Language, ui: ReactElement) {
  const { container } = render(
    <NextIntlClientProvider locale={language} messages={messages[language]}>
      {ui}
    </NextIntlClientProvider>
  );
  // Some ICU versions put a narrow no-break space before AM and PM.
  return () => (container.textContent ?? '').replace(/\s/g, ' ');
}

const texts = (language: Language) =>
  messages[language]['time-tracker'].requests;

describe.each<Language>(['en', 'vi'])('time request in %s', (language) => {
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    {
      approval_status: 'APPROVED' as const,
      approved_at: now.toISOString(),
      approved_by_user: reviewer,
    },
    {
      approval_status: 'REJECTED' as const,
      rejected_at: now.toISOString(),
      rejected_by_user: reviewer,
      rejection_reason: 'Wrong day',
    },
    {
      approval_status: 'NEEDS_INFO' as const,
      needs_info_reason: 'Which task?',
      needs_info_requested_at: now.toISOString(),
      needs_info_requested_by_user: reviewer,
    },
  ])('dates the $approval_status card', (status) => {
    const text = renderIn(
      language,
      <ApprovalStatusCard request={{ ...request, ...status }} />
    );

    expect(text()).toContain(day[language]);
    expect(text()).toContain(nowTime[language]);
  });

  it('names a missing user and dates the request', () => {
    const text = renderIn(language, <UserInfoCard request={request} />);

    expect(text()).toContain(texts(language).detail.unknownUser);
    expect(text()).toContain(day[language]);
    expect(text()).toContain(nowTime[language]);
  });

  it('shows the start and the end', () => {
    const text = renderIn(
      language,
      <RequestViewMode
        imageUrls={[]}
        isLoadingImages={false}
        onImageClick={vi.fn()}
        request={request}
      />
    );

    expect(text()).toContain(day[language]);
    expect(text()).toContain(startTime[language]);
    expect(text()).toContain(nowTime[language]);
  });

  it('shows statuses, changed times and ages in the history', () => {
    const activity: Activity = {
      action_type: 'STATUS_CHANGED',
      actor_avatar_url: null,
      actor_display_name: 'Lan',
      actor_handle: null,
      actor_id: 'user-2',
      changed_fields: null,
      comment_content: null,
      comment_id: null,
      created_at: new Date(now.getTime() - 5 * 60_000).toISOString(),
      feedback_reason: null,
      id: 'activity-1',
      metadata: null,
      new_status: 'APPROVED',
      previous_status: 'PENDING',
      request_id: 'request-1',
    };
    const text = renderIn(
      language,
      <ActivityTimeline
        activities={[
          activity,
          {
            ...activity,
            action_type: 'CONTENT_UPDATED',
            changed_fields: {
              start_time: { new: now.toISOString(), old: start.toISOString() },
            },
            id: 'activity-2',
          },
        ]}
        currentPage={1}
        itemsPerPage={5}
        onItemsPerPageChange={vi.fn()}
        onPageChange={vi.fn()}
        totalCount={2}
      />
    );
    fireEvent.click(screen.getByRole('button'));

    expect(text()).toContain(texts(language).status.pending);
    expect(text()).toContain(texts(language).status.approved);
    expect(text()).not.toMatch(/PENDING|APPROVED/);
    expect(text()).toContain(
      { en: '5 minutes ago', vi: '5 phút trước' }[language]
    );
    expect(text()).toContain(startTime[language]);
    expect(text()).toContain(nowTime[language]);
  });

  it.each([
    [0, texts(language).comments.justNow],
    [5, { en: '5 minutes ago', vi: '5 phút trước' }[language]],
    [5 * 60 + 37, startTime[language]],
    [10 * 24 * 60, { en: 'Feb 23, 2026', vi: '23 thg 2, 2026' }[language]],
  ])('dates a comment written %d minutes ago', (minutes, expected) => {
    const createdAt = new Date(now.getTime() - minutes * 60_000).toISOString();
    const text = renderIn(
      language,
      <CommentItem
        comment={{
          content: 'Done',
          created_at: createdAt,
          id: 'comment-1',
          request_id: 'request-1',
          updated_at: createdAt,
          user: { avatar_url: null, display_name: 'Lan', id: 'user-2' },
          user_id: 'user-2',
        }}
        currentUserId={null}
        requestId="request-1"
        showActions={false}
        wsId="ws-1"
      />
    );

    expect(text()).toContain(expected);
  });
});
