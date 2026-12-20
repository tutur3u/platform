'use client';

import { useMutation } from '@tanstack/react-query';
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
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ComponentProps, useState } from 'react';
import { wikiHref } from '../_lib/routes';
import { WikiMoveDialog } from './wiki-move-dialog';
import { wikiClient } from './wiki-queries';

export interface WikiTreePage {
  id: string;
  path: string;
  title: string;
  position: number;
  revision: number;
}

export function WikiGuardedLink({
  href,
  onClick,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  return (
    <Link
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        guardWikiLinkClick(event, () => router.push(href));
      }}
    />
  );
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
  const href = wikiHref(ws);
  const client = wikiClient(wsId);
  const [moving, setMoving] = useState<WikiTreePage | null>(null);
  const [archiving, setArchiving] = useState<WikiTreePage | null>(null);
  const byId = new Map(pages.map((page) => [page.id, page]));

  const reorder = useMutation({
    mutationFn: (positions: { id: string; position: number }[]) =>
      client.reorderPages(spaceSlug, positions),
    onSuccess: () => router.refresh(),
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
      router.refresh();
    },
    onError: () => toast.error(t('archive_failed')),
  });

  const lookup = (row: { id: string }) => byId.get(row.id);

  return (
    <>
      <WikiPageTree
        activePath={activePath}
        hrefBase={href.space(spaceSlug)}
        linkComponent={Link}
        onLinkClick={(linkHref, event) => {
          if (
            guardWikiLinkClick(event, () => {
              onNavigate?.();
              router.push(linkHref);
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
            router.refresh();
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
