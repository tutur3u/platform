'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChartColumn, RotateCcw } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import {
  notifyPollMutation,
  type PollActionResult,
  pollsKey,
  sendPollAction,
  useCallPolls,
} from '../../lib/polls-client';
import type { ProjectedPoll } from '@tuturuuu/realtime/meet/room-polls';
import type { PollAction } from '../../server/polls';
import { useMeetTool, useRoomContentLocale } from '../context';
import { ActivityPanel, type ActivityState } from '../activity-panel';
import {
  ParticipantPreviewToggle,
  useParticipantPreviewToggle,
} from '../participant-preview';
import { participantPolls } from '../../lib/participant-views';
import { ToolAction } from '../tool-ui';
import { useAnalysisFeedback } from './analysis-feedback';
import { withTransientRetry } from './analysis-retry';
import { PollCard } from './poll-card';
import { PollComposer } from './poll-composer';
import {
  endedUnarchived,
  filterPollList,
  type PollListTab,
  pollListCounts,
} from './poll-list-filter';
import { PollListTabs } from './poll-list-tabs';
import { PollsParticipantPreview } from './polls-participant-preview';
import {
  PollsClosingError,
  pollActionKey,
  usePollsStop,
} from './use-polls-stop';
import { MiraBlockedNotice } from '../../../meet-ai-refusal/mira-blocked-notice';

const STATUS_ORDER: Record<ProjectedPoll['status'], number> = {
  active: 0,
  draft: 1,
  closed: 2,
};

/** Running polls first, then drafts, then closed ones; newest first in each. */
function orderPolls(polls: ProjectedPoll[]) {
  return polls
    .toReversed()
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
}

export function PollsToolPanel() {
  const { meetingId, accountId, requiresAccount, enabled, close } =
    useMeetTool();
  const query = useCallPolls(
    meetingId,
    accountId,
    enabled,
    true,
    requiresAccount
  );
  const t = useTranslations('meet.call.polls');
  const locale = useRoomContentLocale();
  const queryClient = useQueryClient();
  const [draftFallback, setDraftFallback] = useState(false);
  const [summary, setSummary] = useState<{ pollId: string; text: string }>();
  const polls = query.data?.polls ?? [];
  const canManage = query.data?.canManage ?? false;
  const ordered = orderPolls(polls);
  const [tab, setTab] = useState<PollListTab>('active');
  const listed = filterPollList(ordered, tab);
  const counts = pollListCounts(polls);
  const previewPolls = participantPolls(ordered);
  const preview = useParticipantPreviewToggle();
  const activeCount = polls.filter((poll) => poll.status === 'active').length;
  const { track, closing } = usePollsStop({
    meetingId,
    accountId,
    canManage: query.data?.canManage,
    offered: activeCount > 0,
  });
  const mutation = useMutation<PollActionResult, Error, PollAction>({
    mutationKey: pollActionKey(meetingId),
    // An analysis gets one quiet retry after a brief provider outage.
    mutationFn: (action) =>
      track(() =>
        action.action === 'mira_analyze'
          ? withTransientRetry(() => sendPollAction(meetingId, action))
          : sendPollAction(meetingId, action)
      ),
    onMutate: (action) => {
      setDraftFallback(false);
      if (action.action === 'mira_summarize') setSummary(undefined);
    },
    onSuccess: (result, action) => {
      if (action.action === 'mira_summarize') {
        setSummary({
          pollId: action.pollId,
          text:
            result.summary ??
            (result.responseCount === 0
              ? t('no_responses')
              : t('summary_fallback')),
        });
        return;
      }
      if (action.action === 'mira_draft' && result.fallback) {
        setDraftFallback(true);
        return;
      }
      notifyPollMutation(meetingId);
      return queryClient.invalidateQueries({
        queryKey: pollsKey(meetingId, accountId),
      });
    },
  });
  const feedback = useAnalysisFeedback(meetingId);
  const { mutate } = mutation;
  // Analysis reports through toasts, so a press of Analyze now always ends
  // with feedback in view, wherever the panel is scrolled.
  const analyze = useCallback(
    (
      action: Extract<PollAction, { action: 'mira_analyze' }>,
      manual: boolean
    ) =>
      mutate(action, {
        onSuccess: (result) => feedback.done(result, manual),
        onError: (error) =>
          feedback.failed(error, manual, () => analyze(action, true)),
      }),
    [mutate, feedback]
  );
  // Poll controls rest while Polls is stopping and closing for everyone.
  const busy = mutation.isPending || closing;
  const state: ActivityState = query.isPending
    ? { kind: 'loading' }
    : query.isError && !query.data
      ? {
          kind: 'error',
          title: t('load_error'),
          onRetry: () => void query.refetch(),
          retrying: query.isFetching,
        }
      : { kind: 'ready' };

  return (
    <ActivityPanel
      title={t('title')}
      icon={ChartColumn}
      status={
        activeCount ? t('active_count', { count: activeCount }) : undefined
      }
      closeLabel={t('close_panel')}
      onClose={close}
      state={state}
      busy={busy}
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 @5xl:max-w-none">
        {query.isError && query.data && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 text-sm"
          >
            {t('load_error')}
            <ToolAction
              icon={RotateCcw}
              label={t('retry')}
              busy={query.isFetching}
              onClick={() => void query.refetch()}
            />
          </div>
        )}
        {mutation.isError &&
          mutation.variables?.action !== 'mira_analyze' &&
          !(mutation.error instanceof PollsClosingError) && (
            <MiraBlockedNotice
              error={mutation.error}
              meetingId={meetingId}
              retry={() => mutation.mutate(mutation.variables!)}
            >
              <p role="alert" className="text-destructive text-sm">
                {t('action_error')}
              </p>
            </MiraBlockedNotice>
          )}
        {draftFallback && (
          <p role="status" className="text-muted-foreground text-sm">
            {t('draft_retry')}
          </p>
        )}
        {canManage && (
          <PollComposer
            busy={busy}
            locale={locale}
            onSubmit={mutation.mutateAsync}
            trailing={
              previewPolls.length > 0 && (
                <ParticipantPreviewToggle state={preview} />
              )
            }
          />
        )}
        {canManage && previewPolls.length > 0 && (
          <PollsParticipantPreview
            state={preview}
            polls={ordered}
            meetingId={meetingId}
            locale={locale}
            live={!query.isError}
          />
        )}
        {polls.length === 0 && (
          <Empty compact dashed icon={ChartColumn} title={t('empty')} />
        )}
        {polls.length > 0 && (
          <PollListTabs
            tab={tab}
            onTabChange={setTab}
            counts={counts}
            endedCount={endedUnarchived(polls)}
            busy={busy}
            onArchiveEnded={
              canManage
                ? () => mutation.mutate({ action: 'archive_ended' })
                : undefined
            }
          />
        )}
        {polls.length > 0 && listed.length === 0 && (
          <Empty
            compact
            dashed
            icon={ChartColumn}
            title={t(tab === 'archived' ? 'empty_archived' : 'empty_active')}
          />
        )}
        {listed.length > 0 && (
          <div
            className={cn(
              'grid items-start gap-3',
              listed.length > 1 && '@5xl:grid-cols-2'
            )}
          >
            {listed.map((poll) => (
              <PollCard
                key={poll.id}
                poll={poll}
                busy={busy}
                canManage={canManage}
                meetingId={meetingId}
                onAction={mutation.mutate}
                onAnalyze={analyze}
                analyzing={
                  mutation.isPending &&
                  mutation.variables?.action === 'mira_analyze' &&
                  mutation.variables.pollId === poll.id
                }
                onSave={mutation.mutateAsync}
                locale={locale}
                summary={summary?.pollId === poll.id ? summary.text : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </ActivityPanel>
  );
}
