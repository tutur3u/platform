import { Link } from '@tanstack/react-router';
import {
  ArrowLeft,
  CircleCheckBig,
  Sparkles,
  TriangleAlert,
  Upload,
} from '@tuturuuu/icons';
import type { ReviewDecision } from '@tuturuuu/research-core';
import { ReviewCard } from '@tuturuuu/research-ui';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useCopy } from '../../i18n';
import type { ReviewLane } from '../../lib/ports/types';
import type { ReviewViewState } from '../../lib/review-model';
import { TASK_ROUTES } from '../../navigation';
import { reviewCardItem, reviewCardLabels } from './review-labels';

type Params = { locale: string; wsId: string; projectId: string };

/** Renders exactly one Review state; every state has a designed view. */
export function ReviewStage({
  state,
  lane,
  params,
  pending,
  canGoBack,
  onDecide,
  onBack,
  onForward,
  onRetry,
}: {
  state: ReviewViewState;
  lane: ReviewLane;
  params: Params;
  pending: boolean;
  /** Whether an answer from this visit can be opened again. */
  canGoBack: boolean;
  onDecide: (decision: ReviewDecision) => void;
  onBack: () => void;
  onForward: () => void;
  onRetry: () => void;
}) {
  const { m, f } = useCopy();
  const copy = m.review;
  switch (state.kind) {
    case 'loading':
      return (
        <div aria-busy>
          <LoadingRegion srLabel={copy.loading}>
            <div className="flex flex-col gap-4 rounded-xl border p-5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-4/5" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="ml-auto h-9 w-72 max-w-full" />
            </div>
          </LoadingRegion>
        </div>
      );
    case 'error':
      return (
        <Alert variant="destructive">
          <TriangleAlert aria-hidden />
          <AlertDescription>
            <div className="flex flex-wrap items-center gap-3">
              {copy.load_error}
              <Button size="sm" variant="outline" onClick={onRetry}>
                {copy.retry}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      );
    case 'empty':
      return (
        <Empty
          dashed
          headingLevel={2}
          icon={Upload}
          title={copy.empty_title}
          description={copy.empty_description}
          action={
            <Button asChild>
              <Link to={TASK_ROUTES.add} params={params}>
                {copy.action}
              </Link>
            </Button>
          }
        />
      );
    case 'done':
      return (
        <Empty
          headingLevel={2}
          icon={CircleCheckBig}
          announce
          title={copy.done_title}
          description={f(copy.done_description, { total: state.total })}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {canGoBack ? (
                <Button variant="outline" onClick={onBack}>
                  <ArrowLeft aria-hidden />
                  {copy.back}
                </Button>
              ) : null}
              <Button asChild>
                <Link to={TASK_ROUTES.explore} params={params}>
                  <Sparkles aria-hidden />
                  {copy.done_action}
                </Link>
              </Button>
            </div>
          }
        />
      );
    case 'reviewing':
      return (
        <ReviewCard
          key={`${state.item.target.kind}:${state.item.target.id}:${state.revisiting}`}
          item={reviewCardItem(state.item)}
          labels={reviewCardLabels(m, f, state.item, lane, state)}
          pending={pending}
          prior={state.prior !== null}
          onDecide={onDecide}
          onBack={onBack}
          onForward={onForward}
        />
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
