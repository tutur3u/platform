'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { listCanaryInstalls } from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CANARY_ACCESS_QUERY_KEY } from './change';

export function ReportedBlocks() {
  const t = useTranslations('canary-access');
  const [open, setOpen] = useState(false);
  const reports = useInfiniteQuery({
    queryKey: [...CANARY_ACCESS_QUERY_KEY, 'installs'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => listCanaryInstalls(pageParam),
    getNextPageParam: (page) => page.next ?? undefined,
    enabled: open,
    gcTime: 0,
  });
  const people =
    reports.data?.pages.flatMap((page) =>
      page.people.filter((person) => person.block)
    ) ?? [];
  return (
    <SettingsSection title={t('reports.title')}>
      <SettingsSectionBlock>
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t(open ? 'reports.hide' : 'reports.show')}
        </Button>
      </SettingsSectionBlock>
      {open &&
        (reports.isError ? (
          <SettingsSectionMessage
            tone="error"
            action={
              <Button onClick={() => void reports.refetch()}>
                {t('retry')}
              </Button>
            }
          >
            {t('list.failed')}
          </SettingsSectionMessage>
        ) : (
          <>
            {people.length > 0 && (
              <ul className="divide-y divide-border">
                {people.map((person) => (
                  <li
                    key={person.personId}
                    className="break-all px-4 py-3 text-sm"
                  >
                    {person.block &&
                      t('reports.block', {
                        person: person.email,
                        email: person.block.email,
                        id: person.block.id,
                      })}
                  </li>
                ))}
              </ul>
            )}
            {reports.isFetching && (
              <LoadingRegion srLabel={t('list.loading')}>
                <SettingsSectionBlock>
                  <Skeleton className="h-5 w-56" />
                </SettingsSectionBlock>
              </LoadingRegion>
            )}
            {!reports.isFetching && !people.length && !reports.hasNextPage && (
              <SettingsSectionBlock>{t('reports.empty')}</SettingsSectionBlock>
            )}
            {reports.hasNextPage && (
              <SettingsSectionBlock>
                <Button
                  variant="outline"
                  disabled={reports.isFetching}
                  onClick={() => void reports.fetchNextPage()}
                >
                  {t('list.more')}
                </Button>
              </SettingsSectionBlock>
            )}
          </>
        ))}
    </SettingsSection>
  );
}
