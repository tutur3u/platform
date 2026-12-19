'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Globe, MoreHorizontal } from '@tuturuuu/icons';

import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import { Link } from '@/i18n/routing';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  moveSitePage,
  type SitePage,
  type SiteSection,
} from '@/lib/site/site-model';
import { siteHref } from './site-href';
import {
  deleteSitePage,
  moveSitePages,
  publishSitePage,
  siteKeys,
} from './site-actions';
import { SiteDeleteDialog } from './site-delete-dialog';
import { SiteStatusBadge } from './site-status-badge';

type PageAction =
  | { kind: 'publish'; page: SitePage; publish: boolean }
  | { kind: 'move'; page: SitePage; direction: 'up' | 'down' }
  | { kind: 'delete'; page: SitePage };

export function SitePageList({
  wsId,
  ws,
  section,
}: {
  wsId: string;
  ws: string;
  section: SiteSection;
}) {
  const t = useTranslations('wiki.site');
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<SitePage | null>(null);
  const act = useMutation({
    mutationFn: async (action: PageAction) => {
      if (action.kind === 'publish')
        return publishSitePage(wsId, action.page.id, action.publish);
      if (action.kind === 'move')
        return moveSitePages(
          wsId,
          moveSitePage(section.pages, action.page.id, action.direction)
        );
      return deleteSitePage(wsId, action.page.id);
    },
    onSuccess: (_result, action) => {
      if (action.kind === 'publish')
        toast.success(t(action.publish ? 'published' : 'unpublished'));
      if (action.kind === 'delete') {
        toast.success(t('deleted'));
        setDeleting(null);
      }
    },
    onError: () => toast.error(t('action_failed')),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: siteKeys.site(wsId) }),
  });

  if (section.pages.length === 0)
    return (
      <Empty
        dashed
        description={t('section_empty_description')}
        icon={Globe}
        title={t('section_empty_title')}
      />
    );

  const last = section.pages.length - 1;
  return (
    <>
      <ul className="divide-y rounded-lg border">
        {section.pages.map((page, index) => (
          <li className="flex items-center gap-3 px-3 py-2" key={page.id}>
            <div className="min-w-0 flex-1">
              <Link
                className="block truncate font-medium text-sm hover:underline"
                href={siteHref(ws).page(page.id)}
              >
                {page.title}
              </Link>
              <p className="truncate text-muted-foreground text-xs">
                /{page.slug}
              </p>
            </div>
            <SiteStatusBadge status={page.status} />
            <div className="flex items-center">
              <Button
                aria-label={t('move_up', { title: page.title })}
                disabled={index === 0 || act.isPending}
                onClick={() =>
                  act.mutate({ kind: 'move', page, direction: 'up' })
                }
                size="icon"
                variant="ghost"
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                aria-label={t('move_down', { title: page.title })}
                disabled={index === last || act.isPending}
                onClick={() =>
                  act.mutate({ kind: 'move', page, direction: 'down' })
                }
                size="icon"
                variant="ghost"
              >
                <ArrowDown aria-hidden />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label={t('page_actions', { title: page.title })}
                    disabled={act.isPending}
                    size="icon"
                    variant="ghost"
                  >
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link href={siteHref(ws).page(page.id)}>{t('edit')}</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      act.mutate({
                        kind: 'publish',
                        page,
                        publish: page.status !== 'published',
                      })
                    }
                  >
                    {page.status === 'published'
                      ? t('unpublish')
                      : t('publish')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setDeleting(page)}
                  >
                    {t('delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </li>
        ))}
      </ul>
      <SiteDeleteDialog
        busy={act.isPending}
        onConfirm={() =>
          deleting && act.mutate({ kind: 'delete', page: deleting })
        }
        onOpenChange={(open) => !open && setDeleting(null)}
        title={deleting?.title ?? ''}
      />
    </>
  );
}
