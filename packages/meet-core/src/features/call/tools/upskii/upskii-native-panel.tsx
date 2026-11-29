'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  requestUpskiiNative,
  type UpskiiNativeAction,
} from '@tuturuuu/internal-api/upskii-native';
import {
  UPSKII_ORIGIN,
  type UpskiiPresentation,
  upskiiPresentationKey,
} from '@tuturuuu/realtime/meet/room-upskii-presentation';
import type { UpskiiLiveView } from '@tuturuuu/realtime/meet/upskii-live-schema';
import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { UpskiiLessonViewer } from './upskii-lesson-viewer';
import {
  type LiveAssessmentDraft,
  UpskiiNativeAssessment,
} from './upskii-native-assessment';

type UpskiiNativePanelProps = {
  meetingId: string;
  participantId?: string;
  presentation: UpskiiPresentation;
  changed: number;
  navigate?: (section: number) => void;
  live?: { run: UpskiiLiveView; phase: 'open' | 'closed'; guest: boolean };
};

export function UpskiiNativePanel(props: UpskiiNativePanelProps) {
  const key = upskiiPresentationKey(props.presentation);
  return (
    <NativeActivity
      key={JSON.stringify([
        props.meetingId,
        props.participantId,
        key,
        Boolean(props.live),
      ])}
      {...props}
      presentationKey={key}
    />
  );
}

function NativeActivity({
  meetingId,
  participantId,
  presentation,
  presentationKey,
  changed,
  navigate,
  live,
}: UpskiiNativePanelProps & { presentationKey: string }) {
  const t = useTranslations('meet.call.upskii.native');
  const liveText = useTranslations('meet.call.upskii.live');
  const draft = useRef<LiveAssessmentDraft | null>(null);
  const liveInput = live
    ? { live: true as const, ...(live.guest ? { guest: true as const } : {}) }
    : {};
  const closed = live?.phase === 'closed';

  const queryClient = useQueryClient();
  const inFlight = useRef<AbortController | null>(null);
  const [uncertain, setUncertain] = useState<string | null>(null);
  useLayoutEffect(() => () => inFlight.current?.abort(), []);
  const queryKey = [
    'meet',
    'upskii-native',
    meetingId,
    participantId,
    presentationKey,
    changed,
    live?.run.questionIndex,
    live?.run.revealed,
    closed,
  ] as const;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      requestUpskiiNative(
        {
          meetingId,
          presentationKey,
          operation: { action: 'state' },
          ...liveInput,
        },
        signal
      ),
    placeholderData: live ? undefined : keepPreviousData,
    gcTime: 0,
    retry: false,
  });
  const mutation = useMutation({
    mutationFn: async ({
      operation,
      controller,
    }: {
      operation: UpskiiNativeAction;
      controller: AbortController;
    }) => {
      try {
        await queryClient.cancelQueries({ queryKey, exact: true });
        controller.signal.throwIfAborted();
        const result = await requestUpskiiNative(
          { meetingId, presentationKey, operation, ...liveInput },
          controller.signal
        );
        controller.signal.throwIfAborted();
        queryClient.setQueryData(queryKey, result);
      } catch (error) {
        if (
          !controller.signal.aborted &&
          operation.action === 'submit' &&
          !(
            error instanceof InternalApiError &&
            [400, 401, 403, 404, 409, 413, 429].includes(error.status)
          )
        )
          setUncertain(operation.attemptId);
        throw error;
      } finally {
        if (inFlight.current === controller) inFlight.current = null;
      }
    },
    gcTime: 0,
    retry: false,
  });
  const run = (operation: UpskiiNativeAction) => {
    if (
      inFlight.current ||
      ((uncertain || closed) &&
        (operation.action === 'start' || operation.action === 'submit'))
    )
      return;
    const controller = new AbortController();
    inFlight.current = controller;
    mutation.mutate({ operation, controller });
  };
  const data = query.isError ? undefined : query.data;
  const content = data?.content;
  const busy = mutation.isPending || query.isFetching;
  const refresh = async () => {
    await queryClient.cancelQueries({ queryKey, exact: true });
    const canonical = await query.refetch();
    if (!canonical.isSuccess) return;
    const content = canonical.data.content;
    if (
      !uncertain ||
      content.kind === 'submission_received' ||
      (content.kind === 'assessment' &&
        (content.attempt.status === 'in_progress' ||
          content.attempt.status === 'submitted') &&
        content.attempt.id === uncertain)
    ) {
      setUncertain(null);
      mutation.reset();
    }
  };
  // Keep the retry fence if access returns, while showing the current fallback.
  const awaitingConfirmation =
    uncertain &&
    (!content ||
      (content.kind === 'assessment' &&
        (content.attempt.status === 'ready' ||
          content.attempt.status === 'in_progress')));
  const showMutationError =
    mutation.isError &&
    (!uncertain || mutation.variables?.operation.action !== 'submit');

  return (
    <section
      className={cn(
        'mx-auto w-full max-w-4xl space-y-4 text-left',
        content?.kind !== 'lesson' && 'rounded-xl border p-4'
      )}
    >
      {query.isPending && (
        <LoadingRegion srLabel={t('loading')} className="space-y-3">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-3/4" />
        </LoadingRegion>
      )}
      {(query.isError || showMutationError) && (
        <p role="alert" className="text-destructive text-sm">
          {t('error')}
        </p>
      )}
      {awaitingConfirmation && (
        <p role="alert" className="text-destructive text-sm">
          {t('submission_uncertain')}
        </p>
      )}
      {content?.kind === 'submission_received' && (
        <p role="status" className="font-medium">
          {t('submitted')}
        </p>
      )}
      {content?.kind === 'link_required' && (
        <div className="space-y-2">
          <p className="text-sm">{t('link_required')}</p>
          <Button asChild>
            <a
              href={`${UPSKII_ORIGIN}/?connect=tuturuuu`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('link')}
            </a>
          </Button>
        </div>
      )}
      {content?.kind === 'early_access' && (
        <p className="text-sm">{t('early_access')}</p>
      )}
      {content?.kind === 'not_member' &&
        (data?.allowedActions?.includes('join') ? (
          <Button disabled={busy} onClick={() => run({ action: 'join' })}>
            {t('join')}
          </Button>
        ) : (
          <p>{t('consent_required')}</p>
        ))}
      {content?.kind === 'pending' && <p role="status">{t('pending')}</p>}
      {content?.kind === 'unavailable' && (
        <p className="text-sm">{t('unavailable')}</p>
      )}
      {content?.kind === 'lesson' && (
        <UpskiiLessonViewer
          sections={content.sections}
          section={presentation.section}
          navigate={navigate}
        />
      )}
      {content?.kind === 'assessment' &&
        (!closed ||
          content.attempt.status === 'submitted' ||
          content.attempt.status === 'unavailable') && (
          <UpskiiNativeAssessment
            {...content}
            allowedActions={data?.allowedActions}
            run={run}
            busy={busy || !!uncertain}
            live={live && { run: live.run, draft }}
          />
        )}
      {live?.run.revealed && live.run.leaderboard && data?.leaderboard && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-medium">{liveText('leaderboard')}</h3>
          {data.leaderboard.length ? (
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              {data.leaderboard.map((name, index) => (
                // The payload deliberately has no stable identity, and names can repeat.
                // oxlint-disable-next-line react/no-array-index-key
                <li key={index} className="wrap-break-word">
                  {name}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm">{liveText('leaderboard_empty')}</p>
          )}
        </div>
      )}
      {data?.allowedActions?.includes('approve') && !!data.requests.length && (
        <div className="space-y-2 border-t pt-3">
          <h3 className="font-medium" aria-live="polite">
            {t('requests', { count: data.requests.length })}
          </h3>
          <ul className="grid gap-2">
            {data.requests.map((request) => (
              <li
                key={request.id}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="wrap-break-word">{request.displayName}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run({ action: 'approve', requestId: request.id })
                  }
                  aria-label={t('approve_named', { name: request.displayName })}
                >
                  {t('approve')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!query.isPending &&
        (!content ||
          ['link_required', 'unavailable', 'pending'].includes(content.kind) ||
          live?.run.revealed ||
          awaitingConfirmation ||
          showMutationError) && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}>
            {t('refresh')}
          </Button>
        )}
    </section>
  );
}
