'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, History, PencilLine, Share2, Star } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import type { WikiSpaceVisibility } from '@tuturuuu/wiki-core/source';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { wikiHref, wikiMarkdownExportHref } from '../_lib/routes';
import { wikiClient, wikiKeys } from './wiki-queries';
import { WikiShareDialog } from './wiki-share-dialog';

export interface WikiShareSpace {
  slug: string;
  title: string;
  visibility: WikiSpaceVisibility;
  hasShareLink: boolean;
}

const label = 'sr-only sm:not-sr-only';

export function WikiPageActions({
  wsId,
  ws,
  space,
  path,
  canEdit,
  canManage,
  canStar,
}: {
  wsId: string;
  ws: string;
  space: WikiShareSpace;
  path: string;
  canEdit: boolean;
  canManage: boolean;
  /** Stars need workspace or explicit space membership. */
  canStar: boolean;
}) {
  const t = useTranslations('wiki.reader');
  const href = wikiHref(ws);
  const queryClient = useQueryClient();
  const [sharing, setSharing] = useState(false);
  const client = wikiClient(wsId);
  const starredPages = useQuery({
    queryKey: wikiKeys.starred(wsId),
    queryFn: () => client.starred().then((data) => data.pages),
    enabled: canStar,
  });
  const starred = Boolean(
    starredPages.data?.some(
      (page) => page.space_slug === space.slug && page.path === path
    )
  );
  const star = useMutation({
    mutationFn: (next: boolean) => client.setStar(space.slug, path, next),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: wikiKeys.starred(wsId) }),
    onError: () => toast.error(t('star_failed')),
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {canStar && (
        <Button
          aria-label={starred ? t('unstar') : t('star')}
          aria-pressed={starred}
          disabled={star.isPending || starredPages.isPending}
          onClick={() => star.mutate(!starred)}
          size="icon"
          title={starred ? t('unstar') : t('star')}
          variant="ghost"
        >
          <Star
            aria-hidden
            className={cn('size-4', starred && 'fill-current text-warning')}
          />
        </Button>
      )}
      {canEdit && (
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        <Button asChild className="gap-2" size="sm" variant="outline">
          <Link href={href.edit(space.slug, path)}>
            <PencilLine aria-hidden className="size-4" />
            <span className={label}>{t('edit')}</span>
          </Link>
        </Button>
      )}
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <Button asChild className="gap-2" size="sm" variant="ghost">
        <Link href={href.history(space.slug, path)}>
          <History aria-hidden className="size-4" />
          <span className={label}>{t('history')}</span>
        </Link>
      </Button>
      {canManage && (
        <Button
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="gap-2"
          onClick={() => setSharing(true)}
          size="sm"
          variant="ghost"
        >
          <Share2 aria-hidden className="size-4" />
          <span className={label}>{t('share')}</span>
        </Button>
      )}
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <Button asChild className="gap-2" size="sm" variant="ghost">
        <a download href={wikiMarkdownExportHref(wsId, space.slug, path)}>
          <Download aria-hidden className="size-4" />
          <span className={label}>{t('export_md')}</span>
        </a>
      </Button>
      {canManage && (
        <WikiShareDialog
          onOpenChange={setSharing}
          open={sharing}
          space={space}
          wsId={wsId}
        />
      )}
    </div>
  );
}
