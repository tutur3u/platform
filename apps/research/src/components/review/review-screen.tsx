import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, TriangleAlert, Video } from '@tuturuuu/icons';
import type { ReviewDecision } from '@tuturuuu/research-core';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useState } from 'react';
import { useCopy } from '../../i18n';
import { researchKeys, useResearchPorts } from '../../lib/ports/provider';
import type { ReviewLane, ReviewQueueItem } from '../../lib/ports/types';
import {
  canGoBack,
  EMPTY_VISIT,
  recordAnswer,
  reviewProgress,
  reviewViewState,
  revisitedEntry,
  visitBack,
  visitForward,
} from '../../lib/review-model';
import { TASK_ROUTES } from '../../navigation';
import { ResearchPage } from '../shell/research-page';
import { ReviewStage } from './review-stage';

type Params = { locale: string; wsId: string; projectId: string };

const LANES: readonly ReviewLane[] = ['facts', 'ideas'];

/** Review, one fact or idea at a time; answers go to the answer sink. */
export function ReviewScreen({ params }: { params: Params }) {
  const { m, f } = useCopy();
  const copy = m.review;
  const ports = useResearchPorts();
  const queryClient = useQueryClient();
  const { projectId } = params;
  const [lane, setLane] = useState<ReviewLane>('facts');
  // Answered this visit, so Back can reopen an earlier card read-only.
  const [visit, setVisit] = useState(EMPTY_VISIT);

  const counts = useQuery({
    queryKey: researchKeys.reviewCounts(projectId),
    queryFn: () => ports.reviewQueue.counts({ projectId }),
  });
  const queue = useQuery({
    queryKey: researchKeys.review(projectId, lane),
    queryFn: () => ports.reviewQueue.load({ projectId, lane }),
  });
  const answer = useMutation({
    mutationFn: ({
      item,
      decision,
    }: {
      item: ReviewQueueItem;
      decision: ReviewDecision;
    }) =>
      ports.reviewAnswers.submit({ projectId, target: item.target, decision }),
    onSuccess: async (_result, { item, decision }) => {
      setVisit((previous) => recordAnswer(previous, { item, decision }));
      await queryClient.invalidateQueries({
        queryKey: researchKeys.all(projectId),
      });
    },
  });

  const state = reviewViewState({
    status: queue.status,
    queue: queue.data,
    revisit: revisitedEntry(visit),
  });
  const progress = reviewProgress(queue.data);

  const switchLane = (next: string) => {
    if (next !== 'facts' && next !== 'ideas') return;
    setLane(next);
    setVisit(EMPTY_VISIT);
    answer.reset();
  };

  const goBack = () => {
    answer.reset();
    setVisit(visitBack);
  };

  const together = (
    <Button asChild variant="outline" size="sm">
      <Link to={TASK_ROUTES.sessions} params={params}>
        <Video aria-hidden />
        <span className="sr-only sm:not-sr-only">{copy.together}</span>
      </Link>
    </Button>
  );

  return (
    <ResearchPage
      eyebrow={ports.source === 'fixture' ? m.common.sample_data : undefined}
      title={copy.title}
      actions={together}
    >
      <ToggleGroup
        type="single"
        variant="segmented"
        value={lane}
        aria-label={copy.lanes.label}
        className="sm:w-fit"
        onValueChange={switchLane}
      >
        {LANES.map((id) => (
          <ToggleGroupItem key={id} value={id}>
            {f(copy.lanes[id], { count: counts.data?.[id] ?? 0 })}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {progress.total > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Progress
            value={(progress.answered / progress.total) * 100}
            aria-label={copy.progress_label}
            className="min-w-40 flex-1"
          />
          <p className="m-0 text-muted-foreground text-sm tabular-nums">
            {progress.minutesLeft === null
              ? f(copy.progress_done, { total: progress.total })
              : f(copy.progress, {
                  answered: progress.answered,
                  total: progress.total,
                  minutes: progress.minutesLeft,
                })}
          </p>
        </div>
      ) : null}
      {answer.isError ? (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>{copy.save_error}</AlertDescription>
        </Alert>
      ) : null}
      <ReviewStage
        state={state}
        lane={lane}
        params={params}
        pending={answer.isPending}
        canGoBack={canGoBack(visit)}
        onRetry={() => void queue.refetch()}
        onDecide={(decision) => {
          if (state.kind === 'reviewing')
            answer.mutate({ item: state.item, decision });
        }}
        onBack={goBack}
        onForward={() => setVisit(visitForward)}
      />
      {state.kind === 'reviewing' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground text-sm">
          {canGoBack(visit) ? (
            <Button
              variant="ghost"
              size="sm"
              aria-keyshortcuts="ArrowLeft"
              onClick={goBack}
            >
              <ArrowLeft aria-hidden />
              {copy.back}
            </Button>
          ) : null}
          <p className="m-0 hidden md:block">{copy.keyboard}</p>
          <p className="m-0">{copy.gold_note}</p>
        </div>
      ) : null}
    </ResearchPage>
  );
}
