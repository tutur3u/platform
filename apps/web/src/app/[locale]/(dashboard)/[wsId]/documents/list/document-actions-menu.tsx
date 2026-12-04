'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, ExternalLink, Pencil, Trash2 } from '@tuturuuu/icons';
import { deleteWorkspaceDocument } from '@tuturuuu/internal-api/documents';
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
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { documentHierarchyQueryKey } from '@/lib/documents/hierarchy';
import { DocumentRenameDialog } from './document-rename-dialog';
import { isDocsRoomActive } from './error-reason';
import { docsKeys } from './queries';

/**
 * Row actions: open in a new tab, rename and delete. Delete asks through the
 * shared AlertDialog; Web still decides whether the viewer may change a doc.
 */
export function DocumentActionsMenu({
  wsId,
  href,
  documentId,
  title,
  name,
}: {
  wsId: string;
  href: string;
  documentId: string;
  /** What the list shows, used in labels. */
  title: string;
  /** The stored name the rename field starts from. */
  name: string;
}) {
  const t = useTranslations('docs-list');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  const remove = useMutation({
    mutationFn: () => deleteWorkspaceDocument(wsId, documentId),
    onSuccess: () => {
      toast.success(t('deleted'));
      setDialog(null);
      void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
      void queryClient.invalidateQueries({
        queryKey: documentHierarchyQueryKey(wsId),
      });
    },
    onError: (error) => {
      if (!isDocsRoomActive(error)) {
        toast.error(t('delete_failed'));
        return;
      }
      setDialog(null);
      toast.error(t('delete_room_active'), {
        action: { label: t('open_doc'), onClick: () => router.push(href) },
      });
    },
  });

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative z-10 size-8 shrink-0 pointer-coarse:size-11"
            aria-label={t('actions', { name: title })}
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem asChild>
            <Link href={href} target="_blank" rel="noopener">
              <ExternalLink className="size-4" />
              {t('open_new_tab')}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('rename')}>
            <Pencil className="size-4" />
            {t('rename')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setDialog('delete')}
          >
            <Trash2 className="size-4" />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DocumentRenameDialog
        wsId={wsId}
        documentId={documentId}
        href={href}
        name={name}
        open={dialog === 'rename'}
        onOpenChange={(open) => setDialog(open ? 'rename' : null)}
      />
      <AlertDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => setDialog(open ? 'delete' : null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('delete_description', { name: title })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              {t('cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                remove.mutate();
              }}
            >
              {remove.isPending ? t('deleting') : t('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
