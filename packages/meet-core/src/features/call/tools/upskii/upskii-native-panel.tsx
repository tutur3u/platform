'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { ArrowLeft, ArrowRight } from '@tuturuuu/icons';
import {
  requestUpskiiNative,
  type UpskiiNativeAction,
  type UpskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import {
  UPSKII_ORIGIN,
  type UpskiiPresentation,
  upskiiPresentationKey,
} from '@tuturuuu/realtime/meet/room-upskii-presentation';
import { Button } from '@tuturuuu/ui/button';
import { MemoizedReactMarkdown } from '@tuturuuu/ui/markdown';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { UpskiiNativeAssessment } from './upskii-native-assessment';

function UpskiiLesson({
  sections,
  section,
  navigate,
}: Pick<
  Extract<UpskiiNativeState['content'], { kind: 'lesson' }>,
  'sections'
> & {
  section: number;
  navigate?: (section: number) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  const index = Math.min(section, sections.length - 1);
  const current = sections[index];
  if (!current) return null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <p role="status" className="text-muted-foreground text-sm">
          {t('section_position', {
            current: index + 1,
            total: sections.length,
          })}
        </p>
        {navigate && sections.length > 1 && (
          <div className="flex gap-2">
            <Button
              size="icon"
              variant="outline"
              onClick={() => navigate(index - 1)}
              disabled={index === 0}
              aria-label={t('previous')}
            >
              <ArrowLeft className="size-4" />
            </Button>
            <Button
              size="icon"
              variant="outline"
              onClick={() => navigate(index + 1)}
              disabled={index + 1 === sections.length}
              aria-label={t('next')}
            >
              <ArrowRight className="size-4" />
            </Button>
          </div>
        )}
      </div>
      {current.title && (
        <h3 className="wrap-break-word font-semibold">{current.title}</h3>
      )}
      <div className="prose prose-sm dark:prose-invert max-w-none wrap-break-word">
        <MemoizedReactMarkdown
          skipHtml
          disallowedElements={['a', 'img']}
          unwrapDisallowed
        >
          {current.markdown}
        </MemoizedReactMarkdown>
      </div>
    </div>
  );
}

type UpskiiNativePanelProps = {
  meetingId: string;
  participantId?: string;
  presentation: UpskiiPresentation;
  changed: number;
  navigate?: (section: number) => void;
};

export function UpskiiNativePanel(props: UpskiiNativePanelProps) {
  const key = upskiiPresentationKey(props.presentation);
  return (
    <NativeActivity
      key={JSON.stringify([props.meetingId, props.participantId, key])}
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
}: UpskiiNativePanelProps & { presentationKey: string }) {
  const t = useTranslations('meet.call.upskii.native');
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
  ] as const;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      requestUpskiiNative(
        {
          meetingId,
          presentationKey,
          operation: { action: 'state' },
        },
        signal
      ),
    placeholderData: keepPreviousData,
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
          { meetingId, presentationKey, operation },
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
      (uncertain &&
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
    <section className="mx-auto w-full max-w-3xl space-y-4 rounded-xl border p-4 text-left">
      {query.isPending && <p role="status">{t('loading')}</p>}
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
        <UpskiiLesson
          sections={content.sections}
          section={presentation.section ?? 0}
          navigate={navigate}
        />
      )}
      {content?.kind === 'assessment' && (
        <UpskiiNativeAssessment
          {...content}
          allowedActions={data?.allowedActions}
          run={run}
          busy={busy || !!uncertain}
        />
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
          awaitingConfirmation ||
          showMutationError) && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}>
            {t('refresh')}
          </Button>
        )}
    </section>
  );
}
