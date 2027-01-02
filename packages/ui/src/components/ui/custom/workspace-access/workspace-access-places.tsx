'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import type { WorkspaceAccessAdapter } from './types';

/** Places used on the Free plan. Renders nothing where no limit applies. */
export function WorkspaceAccessPlaces({
  adapter,
  workspaceId,
}: {
  adapter: WorkspaceAccessAdapter;
  workspaceId: string;
}) {
  const t = useTranslations('ws-members');
  const { data: places } = useQuery({
    enabled: Boolean(adapter.getFreeMemberPlaces),
    queryFn: () => adapter.getFreeMemberPlaces?.(workspaceId) ?? null,
    // Below the member list, so every change to members refreshes it too.
    queryKey: ['workspace-access', workspaceId, 'members', 'places'],
    staleTime: 30_000,
  });
  if (!places) return null;

  return (
    <div className="mb-4 space-y-1 text-sm">
      <p className="font-medium tabular-nums">
        {t('free_places_used', { max: places.maxMembers, used: places.used })}
      </p>
      {places.used >= places.maxMembers ? (
        <p className="text-muted-foreground">{t('free_places_full')}</p>
      ) : null}
    </div>
  );
}
