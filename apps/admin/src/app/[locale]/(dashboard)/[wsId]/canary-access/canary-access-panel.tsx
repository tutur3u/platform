'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { FlaskConical } from '@tuturuuu/icons';
import { listCanaryAccess } from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { CANARY_ACCESS_QUERY_KEY } from './change';
import { InvitationRow } from './invitation-row';
import { InviteForm } from './invite-form';
import { ReportedBlocks } from './reported-blocks';
import { TeamBlocks } from './team-blocks';

type Before = { invitedAt: string; id: string };

export function CanaryAccessPanel() {
  const t = useTranslations('canary-access');
  const query = useInfiniteQuery({
    queryKey: CANARY_ACCESS_QUERY_KEY,
    queryFn: ({ pageParam }) => listCanaryAccess(pageParam),
    initialPageParam: undefined as Before | undefined,
    getNextPageParam: (page): Before | undefined =>
      page.more ? page.items.at(-1) : undefined,
  });
  const people = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      <InviteForm />
      <SettingsSection description={t('list.hint')} title={t('list.title')}>
        {query.isPending && (
          <LoadingRegion srLabel={t('list.loading')}>
            <SettingsSectionBlock>
              <div className="space-y-2">
                <Skeleton className="h-5 w-56" />
                <Skeleton className="h-4 w-32" />
              </div>
            </SettingsSectionBlock>
          </LoadingRegion>
        )}
        {query.isError && (
          <SettingsSectionMessage
            action={
              <Button onClick={() => void query.refetch()} size="sm">
                {t('retry')}
              </Button>
            }
            tone="error"
          >
            {t(query.data ? 'list.old' : 'list.failed')}
          </SettingsSectionMessage>
        )}
        {query.data && people.length === 0 && (
          <Empty
            compact
            description={t('list.empty_description')}
            icon={FlaskConical}
            title={t('list.empty_title')}
          />
        )}
        {people.length > 0 && (
          <ul className="divide-y divide-border">
            {people.map((person) => (
              <InvitationRow key={person.id} person={person} />
            ))}
          </ul>
        )}
        {query.hasNextPage && (
          <SettingsSectionFooter>
            <Button
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
              size="sm"
              variant="outline"
            >
              {t('list.more')}
            </Button>
          </SettingsSectionFooter>
        )}
      </SettingsSection>
      {query.data && (
        <>
          <TeamBlocks
            blocks={query.data.pages[0]?.blocks ?? []}
            allowances={
              query.data.pages[0]?.exceptions?.filter(
                (item) => item.rule === 'allowed'
              ) ?? []
            }
          />
          <ReportedBlocks />
        </>
      )}
    </>
  );
}
