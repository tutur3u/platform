'use client';

import {
  CircleAlert,
  CircleCheck,
  FileDown,
  Languages,
  Loader2,
  RefreshCw,
  Share2,
  Sparkles,
} from '@tuturuuu/icons';
import {
  ANALYSIS_REFRESH_EVERY,
  type ProjectedPoll,
} from '@tuturuuu/realtime/meet/room-polls';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useRoomContentLocale } from '../context';
import { useEffect, useId } from 'react';
import type { PollAction } from '../../server/polls';
import { ToolAction } from '../tool-ui';
import { analysisActionState, useAnalysisRunning } from './analysis-running';
import { analysisPrintDocument, printDocument } from './answer-analysis-print';
import { analysisSampled } from './answer-analysis-buckets';
import { AnswerAnalysisReport } from './answer-analysis-report';

/** The status line: exactly one of these, never "Analyzing…" while idle. */
export type AnalysisStatus = 'empty' | 'idle' | 'running' | 'progress';

export function analysisStatus(
  count: number,
  hasAnalysis: boolean,
  analyzing: boolean
): AnalysisStatus {
  if (!count) return 'empty';
  if (analyzing) return 'running';
  return hasAnalysis ? 'progress' : 'idle';
}

/**
 * Mira's room-wide reading of short and long answers. A host's device asks
 * for an analysis from the first answer, refreshes it after every five new
 * answers and once more when the question closes, and Analyze now runs one
 * for any new answer; the room keeps one copy, which hosts can share.
 * Archived questions never analyze on their own, and a room language change
 * offers a refresh in the room language instead of re-running by itself.
 * `onAnalyze` decides whether an automatic request may run, from the
 * meeting's record of requests, so a remount never asks again.
 * A room manager's analysis covers every submitted answer. The status line
 * says "Analyzing…" only while a request for this question runs; results and
 * failures arrive through the analysis toasts.
 */
export function AnswerAnalysis({
  poll,
  canManage,
  busy,
  onAction,
  onAnalyze,
  analyzing = false,
}: {
  poll: ProjectedPoll;
  canManage: boolean;
  busy: boolean;
  onAction: (action: PollAction) => void;
  /** Runs an analysis; `manual` when the host pressed Analyze now. */
  onAnalyze: (
    action: Extract<PollAction, { action: 'mira_analyze' }>,
    manual: boolean
  ) => void;
  /** An analysis request for this question is running. */
  analyzing?: boolean;
}) {
  const t = useTranslations('meet.call.polls');
  const locale = useRoomContentLocale();
  const id = useId();
  const count = poll.results?.responseCount ?? 0;
  const analysis = poll.analysis;
  const analyzed = analysis?.answerCount ?? 0;
  // The status line and the export count only answers the model read; the
  // refresh schedule follows every answer the analysis covers.
  const read = analysis ? analysisSampled(analysis) : 0;
  // Any manager's request holds the room's lease, so every manager sees it.
  const leased = useAnalysisRunning(poll.analysisRunningUntil);
  const running = analyzing || leased;
  const status = analysisStatus(count, !!analysis, running);
  // The room says whether its copy covers the current answers; an answer
  // replaced with the same count still needs a run.
  const current = poll.analysisCurrent ?? count === analyzed;
  const due =
    canManage &&
    poll.status !== 'draft' &&
    !poll.archivedAt &&
    count > 0 &&
    !current &&
    (!analysis ||
      poll.status === 'closed' ||
      count - analyzed >= ANALYSIS_REFRESH_EVERY);
  const action = analysisActionState(!!analysis, current);
  useEffect(() => {
    // Another manager's running analysis already covers this request.
    if (!due || busy || leased) return;
    onAnalyze({ action: 'mira_analyze', pollId: poll.id, locale }, false);
  }, [due, busy, leased, count, onAnalyze, poll.id, locale]);
  const run = () =>
    onAnalyze({ action: 'mira_analyze', pollId: poll.id, locale }, true);

  if (!analysis && !canManage) return null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-testid="meet-quiz-analysis"
      className="flex flex-col gap-3 rounded-xl border bg-card p-3 shadow-xs"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h4
          id={`${id}-title`}
          className="flex min-w-0 flex-1 items-center gap-1.5 font-medium"
        >
          <Sparkles aria-hidden className="size-4" />
          {t('analysis_title')}
        </h4>
        {canManage && analysis && (
          <ToolAction
            icon={FileDown}
            label={t('analysis_export')}
            onClick={() =>
              printDocument(
                analysisPrintDocument({
                  question: poll.question,
                  analysis,
                  generatedAt: new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(analysis.generatedAt),
                  locale,
                  labels: {
                    title: t('analysis_title'),
                    responses: t('analysis_progress', {
                      analyzed: read,
                      count,
                    }),
                    generated: t('analysis_generated'),
                    groups: t('analysis_groups'),
                    unclassified: t('analysis_unclassified'),
                    notInSample: t('analysis_not_in_sample'),
                    misconceptions: t('analysis_misconceptions'),
                    strengths: t('analysis_strengths'),
                    gaps: t('analysis_gaps'),
                    trends: t('analysis_trends'),
                    highlights: t('analysis_highlights'),
                    next: t('analysis_next'),
                    student: (number) => t('analysis_student', { number }),
                  },
                })
              )
            }
          />
        )}
        {canManage && count > 0 && (
          <ToolAction
            icon={action === 'current' ? CircleCheck : RefreshCw}
            label={t(
              action === 'current'
                ? 'analysis_up_to_date'
                : action === 'stale'
                  ? 'analysis_rerun'
                  : 'analysis_refresh'
            )}
            busy={running}
            disabled={busy || current}
            onClick={run}
          />
        )}
        {canManage && current && poll.analysisLanguageStale && (
          <ToolAction
            icon={Languages}
            label={t('analysis_room_language')}
            busy={running}
            disabled={busy}
            onClick={run}
          />
        )}
      </header>
      {status !== 'idle' && (
        // One tone per state: running, up to date, or new answers since.
        <p
          role="status"
          className={cn(
            'flex w-fit items-center gap-1.5 rounded-full px-2 py-0.5 text-xs tabular-nums',
            status === 'running' && 'bg-info/10 text-info',
            status === 'progress' &&
              (current
                ? 'bg-success/10 text-success'
                : 'bg-warning/10 text-warning'),
            status === 'empty' && 'text-muted-foreground'
          )}
        >
          {status === 'running' && (
            <Loader2
              aria-hidden
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
          )}
          {status === 'progress' &&
            (current ? (
              <CircleCheck aria-hidden className="size-3.5" />
            ) : (
              <CircleAlert aria-hidden className="size-3.5" />
            ))}
          {status === 'progress'
            ? t('analysis_progress', { analyzed: read, count })
            : t(`analysis_${status}`)}
        </p>
      )}
      {analysis && (
        // The whole report shows, so no list is clipped; the poll card's
        // own bounded region scrolls a long reading.
        <div
          role="region"
          aria-label={t('analysis_report')}
          data-testid="meet-quiz-analysis-report"
        >
          <AnswerAnalysisReport
            analysis={analysis}
            count={analyzed}
            canReveal={canManage && !poll.anonymous}
            onReveal={(responseId) =>
              onAction({
                action: 'analysis_reveal',
                pollId: poll.id,
                responseId,
              })
            }
          />
        </div>
      )}
      {canManage && analysis && (
        <div className="flex items-center justify-between gap-3 border-t pt-3">
          <div className="grid gap-0.5">
            <label
              htmlFor={`${id}-share`}
              className="flex items-center gap-1.5 text-sm"
            >
              <Share2 aria-hidden className="size-4 text-muted-foreground" />
              {t('analysis_share')}
            </label>
            <p
              id={`${id}-share-hint`}
              className="text-muted-foreground text-xs"
            >
              {t('analysis_share_hint')}
            </p>
          </div>
          <Switch
            id={`${id}-share`}
            aria-describedby={`${id}-share-hint`}
            checked={analysis.shared}
            disabled={busy}
            onCheckedChange={(shared) =>
              onAction({ action: 'analysis_share', pollId: poll.id, shared })
            }
          />
        </div>
      )}
    </section>
  );
}
