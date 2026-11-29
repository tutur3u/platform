'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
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

export function UpskiiNativePanel({
  meetingId,
  participantId,
  presentation,
  changed,
  navigate,
}: {
  meetingId: string;
  participantId?: string;
  presentation: UpskiiPresentation;
  changed: number;
  navigate?: (section: number) => void;
}) {
  const t = useTranslations('meet.call.upskii.native');
  const queryClient = useQueryClient();
  const presentationKey = upskiiPresentationKey(presentation);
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
    mutationFn: (operation: UpskiiNativeAction) =>
      requestUpskiiNative({ meetingId, presentationKey, operation }),
    retry: false,
    onSuccess: (result) => queryClient.setQueryData(queryKey, result),
  });
  const run = (operation: UpskiiNativeAction) => mutation.mutate(operation);
  const data = query.isError ? undefined : query.data;
  const content = data?.content;
  const busy = mutation.isPending || query.isFetching;
  const refresh = () => {
    mutation.reset();
    void query.refetch();
  };

  return (
    <section className="mx-auto w-full max-w-3xl space-y-4 rounded-xl border p-4 text-left">
      {query.isPending && <p role="status">{t('loading')}</p>}
      {(query.isError || mutation.isError) && (
        <p role="alert" className="text-destructive text-sm">
          {t('error')}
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
      {content?.kind === 'not_member' && (
        <Button disabled={busy} onClick={() => run({ action: 'join' })}>
          {t('join')}
        </Button>
      )}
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
        <UpskiiNativeAssessment {...content} run={run} busy={busy} />
      )}
      {!!data?.requests.length && (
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
          mutation.isError) && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={refresh}>
            {t('refresh')}
          </Button>
        )}
    </section>
  );
}
