'use client';

import { withAppBase } from '@tuturuuu/start-bridge/app-url';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { WikiPageTree } from '@tuturuuu/ui/wiki/wiki-page-tree';
import {
  guardWikiLinkClick,
  guardWikiNavigation,
} from '@tuturuuu/ui/wiki/wiki-unsaved-guard';
import { isWithinWikiPath } from '@tuturuuu/wiki-core/source';
import Link from '@tuturuuu/start-bridge/next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { wikiHref } from '../_lib/routes';
import { WikiMoveDialog } from './wiki-move-dialog';
import { wikiClient, wikiKeys } from './wiki-queries';

export interface WikiTreePage {
  id: string;
  path: string;
  title: string;
  position: number;
  revision: number;
}

export function WikiSpaceTree({
  wsId,
  ws,
  spaceSlug,
  pages,
  activePath,
  canEdit,
  onNavigate,
}: {
  wsId: string;
  ws: string;
  spaceSlug: string;
  pages: WikiTreePage[];
  activePath?: string;
  canEdit: boolean;
  onNavigate?: () => void;
}) {
  const t = useTranslations('wiki.tree');
  const router = useRouter();
  const queryClient = useQueryClient();
  const href = wikiHref(ws);
  const spaceHref = withAppBase(href.space(spaceSlug));
  const client = wikiClient(wsId);
  const [moving, setMoving] = useState<WikiTreePage | null>(null);
  const [archiving, setArchiving] = useState<WikiTreePage | null>(null);
  const byId = new Map(pages.map((page) => [page.id, page]));

  const refreshSpace = () => {
    void queryClient.invalidateQueries({
      queryKey: wikiKeys.space(wsId, spaceSlug),
    });
    router.refresh();
  };

  const reorder = useMutation({
    mutationFn: (positions: { id: string; position: number }[]) =>
      client.reorderPages(spaceSlug, positions),
    onSuccess: refreshSpace,
    onError: () => toast.error(t('reorder_failed')),
  });
  const archive = useMutation({
    mutationFn: (page: WikiTreePage) =>
      client.archivePage(spaceSlug, page.path),
    onSuccess: (_result, page) => {
      setArchiving(null);
      toast.success(t('archived', { title: page.title }));
      if (activePath && isWithinWikiPath(activePath, page.path))
        router.push(href.space(spaceSlug));
      refreshSpace();
    },
    onError: () => toast.error(t('archive_failed')),
  });

  const lookup = (row: { id: string }) => byId.get(row.id);

  return (
    <>
      <WikiPageTree
        activePath={activePath}
        hrefBase={spaceHref}
        linkComponent={Link}
        onLinkClick={(linkHref, event) => {
          const pagePath = linkHref.startsWith(`${spaceHref}/`)
            ? linkHref.slice(spaceHref.length + 1)
            : '';
          const target = pagePath
            ? href.page(spaceSlug, pagePath)
            : href.space(spaceSlug);
          if (
            guardWikiLinkClick(event, () => {
              onNavigate?.();
              router.push(target);
            })
          ) {
            onNavigate?.();
          }
        }}
        pages={pages}
        readOnly={!canEdit}
        {...(canEdit && {
          onReorder: (positions) => reorder.mutate(positions),
          onAddChild: (row) => {
            guardWikiNavigation(() => {
              onNavigate?.();
              router.push(href.create(spaceSlug, row.path));
            });
          },
          onMove: (row) => {
            const target = lookup(row);
            if (!target) return;
            if (activePath && isWithinWikiPath(activePath, target.path)) {
              guardWikiNavigation(() => setMoving(target));
              return;
            }
            setMoving(target);
          },
          onArchive: (row) => {
            const target = lookup(row);
            if (!target) return;
            if (activePath && isWithinWikiPath(activePath, target.path)) {
              guardWikiNavigation(() => setArchiving(target));
              return;
            }
            setArchiving(target);
          },
        })}
      />
      {moving && (
        <WikiMoveDialog
          onClose={() => setMoving(null)}
          onMoved={(path) => {
            setMoving(null);
            if (activePath && isWithinWikiPath(activePath, moving.path))
              router.push(href.page(spaceSlug, path));
            refreshSpace();
          }}
          page={moving}
          pages={pages}
          spaceSlug={spaceSlug}
          wsId={wsId}
        />
      )}
      <AlertDialog
        onOpenChange={(open) => !open && setArchiving(null)}
        open={archiving !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('archive_title', { title: archiving?.title ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('archive_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={archive.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (archiving) archive.mutate(archiving);
              }}
            >
              {t('archive')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
