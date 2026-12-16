'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { History } from '@tuturuuu/icons';
import {
  type AdminAccessAuditEvent,
  type ListAdminAccessAuditResponse,
  listAdminAccessAudit,
} from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { useFormatter, useTranslations } from 'next-intl';
import { ADMIN_ACCESS_AUDIT_QUERY_KEY } from './query-keys';

function eventSubject(event: AdminAccessAuditEvent) {
  if (event.path) return event.path;
  const email = event.details.email;
  return typeof email === 'string' ? email : null;
}

export function AuditLog({
  initialData,
}: {
  initialData: ListAdminAccessAuditResponse | null;
}) {
  const t = useTranslations('admin-access');
  const format = useFormatter();
  const query = useInfiniteQuery({
    getNextPageParam: (page: ListAdminAccessAuditResponse) =>
      page.nextCursor ?? undefined,
    initialData: initialData
      ? { pageParams: [undefined], pages: [initialData] }
      : undefined,
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => listAdminAccessAudit({ before: pageParam }),
    queryKey: ADMIN_ACCESS_AUDIT_QUERY_KEY,
  });

  if (query.isError && !query.data) {
    return (
      <SettingsSection title={t('audit.title')}>
        <SettingsSectionMessage
          action={
            <Button onClick={() => void query.refetch()} size="sm">
              {t('retry')}
            </Button>
          }
          role="alert"
          tone="error"
        >
          {t('audit.load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  }

  const events = query.data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <SettingsSection title={t('audit.title')}>
      {events.length === 0 ? (
        <Empty compact icon={History} title={t('audit.empty')} />
      ) : (
        <ul className="divide-y divide-border">
          {events.map((event) => {
            const subject = eventSubject(event);
            return (
              <li
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 md:px-5"
                key={event.id}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm">
                    <span className="font-medium">
                      {event.actor ?? t('audit.unknown_actor')}
                    </span>{' '}
                    <span className="text-muted-foreground">
                      {t(`audit.actions.${event.action}`)}
                    </span>
                  </p>
                  {subject && (
                    <p className="break-all font-mono text-muted-foreground text-xs">
                      {subject}
                    </p>
                  )}
                </div>
                <time
                  className="shrink-0 text-muted-foreground text-xs tabular-nums"
                  dateTime={event.occurredAt}
                >
                  {format.dateTime(new Date(event.occurredAt), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              </li>
            );
          })}
        </ul>
      )}
      {query.hasNextPage && (
        <div className="flex justify-center px-4 py-3">
          <Button
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
            size="sm"
            type="button"
            variant="outline"
          >
            {t('audit.load_more')}
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}
