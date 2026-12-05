'use client';

import { Building2, Lock, RotateCcw } from '@tuturuuu/icons';
import type { ResourceGrant } from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import { Button } from '../../button';
import { Empty } from '../../empty';
import { LoadingRegion, SkeletonList } from '../../skeleton';
import { SettingsSectionMessage } from '../settings-section';
import type { ShareGrantsView } from './share-grant-helpers';
import { ShareGrantRow } from './share-grant-row';
import type { ResourceGrantMutations } from './use-resource-grants';

interface ShareGrantListProps {
  view: ShareGrantsView;
  onRetry: () => void;
  mutations: ResourceGrantMutations;
}

/** Who has access: one designed view per grants state. */
export function ShareGrantList({
  view,
  onRetry,
  mutations,
}: ShareGrantListProps) {
  const t = useTranslations('share-with-workspace');

  switch (view.kind) {
    case 'loading':
      return (
        <LoadingRegion srLabel={t('loading')}>
          <SkeletonList rows={2} withAvatar withSubtitle withTrailing />
        </LoadingRegion>
      );
    case 'error':
      return (
        <SettingsSectionMessage
          tone="error"
          action={
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              <RotateCcw className="size-4" />
              {t('retry')}
            </Button>
          }
        >
          {t('load_failed')}
        </SettingsSectionMessage>
      );
    case 'unavailable':
      return (
        <Empty compact announce icon={Lock} title={t('unavailable_title')} />
      );
    case 'hidden':
      return (
        <Empty
          compact
          icon={Lock}
          title={
            view.reason === 'forbidden'
              ? t('error_forbidden')
              : t('unavailable_title')
          }
        />
      );
    case 'ready':
      if (view.grants.length === 0)
        return <Empty compact icon={Building2} title={t('empty_title')} />;
      return (
        <ul className="divide-y" aria-label={t('who_has_access')}>
          {view.grants.map((grant: ResourceGrant) => (
            <ShareGrantRow
              key={grant.id}
              grant={grant}
              mutations={view.canManage ? mutations : undefined}
            />
          ))}
        </ul>
      );
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}
