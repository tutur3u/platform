'use client';

import { History, Loader2 } from '@tuturuuu/icons';
import type {
  AiProviderCredentialOutcome,
  AiProviderCredentialSummary,
} from '@tuturuuu/internal-api/infrastructure';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { SettingsSectionMessage } from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { FadeIn, LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { useFormatter, useTranslations } from 'next-intl';
import { useProviderCredentialEvents } from './use-provider-credentials';

const OUTCOME_VARIANT = {
  rejected: 'error',
  success: 'success',
  unavailable: 'warning',
  unknown: 'secondary',
} as const satisfies Record<AiProviderCredentialOutcome, string>;

export function CredentialAuditSheet({
  credential,
  onClose,
}: {
  credential: AiProviderCredentialSummary | null;
  onClose: () => void;
}) {
  const t = useTranslations('ai-providers-admin');
  const format = useFormatter();
  const events = useProviderCredentialEvents(credential?.id ?? null);
  const rows = events.data?.pages.flatMap((page) => page.data) ?? [];

  const body = (() => {
    if (events.isPending) {
      return (
        <LoadingRegion srLabel={t('audit.loading')}>
          <SkeletonList rows={4} withAvatar={false} />
        </LoadingRegion>
      );
    }
    if (events.isError) {
      return (
        <SettingsSectionMessage
          action={
            <Button
              onClick={() => void events.refetch()}
              size="sm"
              variant="outline"
            >
              {t('actions.retry')}
            </Button>
          }
          className="px-0"
          tone="error"
        >
          {t('audit.error')}
        </SettingsSectionMessage>
      );
    }
    if (rows.length === 0) {
      return <Empty announce compact icon={History} title={t('audit.empty')} />;
    }
    return (
      <FadeIn>
        <ol className="divide-y">
          {rows.map((event) => (
            <li className="space-y-0.5 py-3" key={event.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="flex items-center gap-2 font-medium text-sm">
                  {t(`audit.operations.${event.operation}`)}
                  <Badge variant={OUTCOME_VARIANT[event.outcome]}>
                    {t(`audit.outcomes.${event.outcome}`)}
                  </Badge>
                </span>
                {event.occurredAt && (
                  <time
                    className="text-muted-foreground text-xs"
                    dateTime={event.occurredAt}
                  >
                    {format.dateTime(new Date(event.occurredAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </time>
                )}
              </div>
              <p className="break-all text-muted-foreground text-xs">
                {[
                  event.revision === null
                    ? null
                    : t('meta.revision', { revision: event.revision }),
                  event.providerEpoch === null
                    ? null
                    : t('meta.epoch', { epoch: event.providerEpoch }),
                  event.actorUserId,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </li>
          ))}
        </ol>
        {events.hasNextPage && (
          <Button
            className="mt-2 w-full"
            disabled={events.isFetchingNextPage}
            onClick={() => void events.fetchNextPage()}
            variant="outline"
          >
            {events.isFetchingNextPage && (
              <Loader2 className="h-4 w-4 animate-spin" />
            )}
            {t('actions.load_more')}
          </Button>
        )}
      </FadeIn>
    );
  })();

  return (
    <Sheet
      onOpenChange={(next) => !next && onClose()}
      open={credential !== null}
    >
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t('audit.title')}</SheetTitle>
          <SheetDescription className="break-words">
            {credential?.displayName}
          </SheetDescription>
        </SheetHeader>
        <div aria-busy={events.isPending} className="px-4 pb-6">
          {body}
        </div>
      </SheetContent>
    </Sheet>
  );
}
