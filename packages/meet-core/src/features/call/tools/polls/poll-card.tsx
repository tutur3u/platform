'use client';

import {
  Archive,
  ArchiveRestore,
  Eye,
  EyeOff,
  Pencil,
  Play,
  RotateCcw,
  Sparkles,
  Square,
} from '@tuturuuu/icons';
import {
  isPollArchived,
  type ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useId, useState } from 'react';
import type { PollActionResult } from '../../lib/polls-client';
import type { PollAction } from '../../server/polls';
import { ToolAction } from '../tool-ui';
import { PollBallot } from './poll-ballot';
import { PollComposer } from './poll-composer';
import { PollHostMenu } from './poll-host-menu';
import { AnswerAnalysis } from './answer-analysis';
import { PollResults } from './poll-results';

function myTallyRows(poll: ProjectedPoll) {
  const response = poll.myResponse;
  if (!response || !('options' in poll)) return undefined;
  const ids =
    response.type === 'single_choice'
      ? [response.optionId]
      : response.type === 'multiple_choice'
        ? response.optionIds
        : [];
  return new Set(
    poll.options.flatMap(({ id }, index) => (ids.includes(id) ? [index] : []))
  );
}

function StatusBadge({ status }: { status: ProjectedPoll['status'] }) {
  const t = useTranslations('meet.call.polls');
  if (status === 'active')
    return (
      <Badge variant="success">
        <span
          aria-hidden
          className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
        />
        {t('active')}
      </Badge>
    );
  return (
    <Badge variant={status === 'draft' ? 'outline' : 'secondary'}>
      {t(status)}
    </Badge>
  );
}

export function PollCard({
  poll,
  meetingId,
  busy,
  canManage,
  onAction,
  onAnalyze,
  analyzing = false,
  onSave,
  locale,
  summary,
}: {
  poll: ProjectedPoll;
  meetingId: string;
  busy: boolean;
  canManage: boolean;
  onAction: (action: PollAction) => void;
  onAnalyze: ComponentProps<typeof AnswerAnalysis>['onAnalyze'];
  /** An analysis request for this question is running. */
  analyzing?: boolean;
  onSave: (action: PollAction) => Promise<PollActionResult>;
  locale: 'en' | 'vi';
  summary?: string;
}) {
  const t = useTranslations('meet.call.polls');
  const [editing, setEditing] = useState(false);
  const [voting, setVoting] = useState(false);
  const questionId = useId();
  const { id: pollId, status } = poll;
  const archived = isPollArchived(poll);
  const regularPoll = !poll.kind || poll.kind === 'poll';
  if (editing && canManage && regularPoll && status === 'draft')
    return (
      <PollComposer
        busy={busy}
        draft={poll}
        locale={locale}
        onSubmit={onSave}
        onCancel={() => setEditing(false)}
      />
    );

  const meta = [
    t(poll.type),
    poll.type === 'multiple_choice' && t('up_to', { count: poll.maxChoices }),
    poll.anonymous && t('anonymous'),
  ].filter(Boolean);
  // Hosts watch the results and vote only on request; attendees vote first.
  const showBallot = status === 'active' && !archived && (!canManage || voting);
  const ballot = showBallot && (
    <PollBallot
      key={JSON.stringify(poll.myResponse)}
      poll={poll}
      busy={busy}
      onVote={(response) => onAction({ action: 'vote', pollId, response })}
    />
  );

  const answerPoll =
    poll.type === 'short_answer' || poll.type === 'long_answer';
  const results =
    status === 'draft' ? null : poll.results ? (
      <PollResults results={poll.results} mine={myTallyRows(poll)} />
    ) : (
      <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
        <EyeOff aria-hidden className="size-3.5" />
        {t('results_hidden')}
      </p>
    );
  const analysis = answerPoll && (
    <AnswerAnalysis
      poll={poll}
      canManage={canManage}
      busy={busy}
      onAction={onAction}
      onAnalyze={onAnalyze}
      analyzing={analyzing}
    />
  );
  const summaryNote = summary && (
    <div
      role="status"
      className="flex flex-col gap-1 rounded-xl border bg-muted/30 p-3"
    >
      <p className="flex items-center gap-1.5 font-medium">
        <Sparkles aria-hidden className="size-4" />
        {t('mira_summary')}
      </p>
      <p className="wrap-break-word whitespace-pre-wrap">{summary}</p>
    </div>
  );
  // Free-text polls keep the answers beside Mira's reading; choice polls
  // keep the question beside its results. The side column only splits off
  // once the card itself is wide, and stays in view while the answers scroll.
  const side = answerPoll ? (
    <>
      {analysis}
      {summaryNote}
    </>
  ) : (
    <>
      {results}
      {summaryNote}
    </>
  );
  const hasSide = answerPoll
    ? canManage || !!poll.analysis || !!summary
    : !!results;

  return (
    <article
      aria-label={poll.question}
      className={cn(
        '@container/poll flex flex-col gap-3 rounded-2xl border bg-card p-4 text-sm motion-safe:animate-(--animate-fade-up)',
        answerPoll && hasSide && '@5xl:col-span-2'
      )}
    >
      {/* The question and everything under it scroll inside a fixed height,
          so the host actions below stay in place. */}
      <div
        role="region"
        aria-labelledby={questionId}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be reachable by keyboard
        tabIndex={0}
        data-testid="meet-poll-body"
        className={cn(
          '-m-1 grid max-h-96 gap-3 overflow-y-auto overscroll-contain rounded-lg p-1 focus-visible:outline-2 focus-visible:outline-ring md:max-h-128',
          hasSide && '@3xl/poll:grid-cols-2 @3xl/poll:gap-6'
        )}
      >
        <div className="flex min-w-0 flex-col gap-3">
          <header className="flex items-start gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs">
                <StatusBadge status={status} />
                {archived && (
                  <Badge variant="outline">
                    <Archive aria-hidden className="size-3" />
                    {t('archived')}
                  </Badge>
                )}
                <span>{meta.join(' · ')}</span>
              </div>
              <h3
                id={questionId}
                className="wrap-break-word font-semibold text-base text-foreground leading-snug @3xl/poll:text-lg"
              >
                {poll.question}
              </h3>
            </div>
            {canManage && (
              <PollHostMenu
                meetingId={meetingId}
                pollId={pollId}
                question={poll.question}
                launched={status !== 'draft'}
                busy={busy}
                live={status === 'active'}
                archived={archived}
                onVote={
                  status === 'active' && !voting && !archived
                    ? () => setVoting(true)
                    : undefined
                }
                onSummarize={() =>
                  onAction({ action: 'mira_summarize', pollId, locale })
                }
                onArchive={() => onAction({ action: 'archive', pollId })}
                onUnarchive={() => onAction({ action: 'unarchive', pollId })}
                onDelete={() => onAction({ action: 'delete', pollId })}
              />
            )}
          </header>
          {status === 'draft' && 'options' in poll && (
            <ul className="flex flex-col gap-1.5 text-muted-foreground">
              {poll.options.map((option) => (
                <li key={option.id} className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className={cn(
                      'size-3.5 shrink-0 border border-muted-foreground/50',
                      poll.type === 'multiple_choice'
                        ? // oxlint-disable-next-line shadcn/no-arbitrary-values -- pin-2c follow-up: design-preserving refactor
                          'rounded-[4px]'
                        : 'rounded-full'
                    )}
                  />
                  <span className="min-w-0 wrap-break-word">
                    {option.label}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {ballot}
          {answerPoll && results}
          {'modelAnswer' in poll && poll.modelAnswer && (
            <div className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3">
              <p className="font-medium text-xs">{t('model_answer')}</p>
              <p className="wrap-break-word whitespace-pre-wrap">
                {poll.modelAnswer}
              </p>
            </div>
          )}
          {!hasSide && summaryNote}
        </div>
        {hasSide && (
          <div className="flex min-w-0 flex-col gap-3 @3xl/poll:sticky @3xl/poll:top-0 @3xl/poll:self-start">
            {side}
          </div>
        )}
      </div>
      {canManage && archived && (
        <footer className="flex flex-wrap gap-2 border-t pt-3">
          {poll.resultsWithheld && (
            <ToolAction
              icon={Eye}
              label={t('show_room')}
              disabled={busy}
              onClick={() =>
                onAction({ action: 'visibility', pollId, resultsVisible: true })
              }
            />
          )}
          {archived && (
            <ToolAction
              icon={ArchiveRestore}
              label={t('unarchive')}
              disabled={busy}
              onClick={() => onAction({ action: 'unarchive', pollId })}
            />
          )}
        </footer>
      )}
      {canManage &&
        !archived &&
        (status !== 'closed' || regularPoll || poll.resultsWithheld) && (
          <footer className="flex flex-wrap gap-2 border-t pt-3">
            {poll.resultsWithheld && (
              <ToolAction
                icon={Eye}
                label={t('show_room')}
                disabled={busy}
                onClick={() =>
                  onAction({
                    action: 'visibility',
                    pollId,
                    resultsVisible: true,
                  })
                }
              />
            )}
            {status === 'draft' && (
              <ToolAction
                variant="default"
                icon={Play}
                label={t('launch')}
                disabled={busy}
                onClick={() => onAction({ action: 'launch', pollId })}
              />
            )}
            {status === 'draft' && regularPoll && (
              <ToolAction
                icon={Pencil}
                label={t('edit_draft')}
                disabled={busy}
                onClick={() => setEditing(true)}
              />
            )}
            {status === 'active' && (
              <>
                <ToolAction
                  variant="default"
                  icon={Square}
                  label={t('close_poll')}
                  disabled={busy}
                  onClick={() => onAction({ action: 'close', pollId })}
                />
                <ToolAction
                  icon={poll.resultsVisible ? EyeOff : Eye}
                  label={t(poll.resultsVisible ? 'hide_room' : 'show_room')}
                  disabled={busy}
                  onClick={() =>
                    onAction({
                      action: 'visibility',
                      pollId,
                      resultsVisible: !poll.resultsVisible,
                    })
                  }
                />
              </>
            )}
            {status === 'closed' && regularPoll && (
              <ToolAction
                icon={RotateCcw}
                label={t('reopen')}
                disabled={busy}
                onClick={() => onAction({ action: 'reopen', pollId })}
              />
            )}
          </footer>
        )}
    </article>
  );
}
