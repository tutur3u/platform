'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { documentHierarchyQueryKey } from '@tuturuuu/docs-core/hierarchy';
import { FileText, Globe2, MoreHorizontal, Trash2 } from '@tuturuuu/icons';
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
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import moment from 'moment';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '@/i18n/routing';
import { type DocsListItem, docsKeys } from '../_lib/queries';

export function DocumentCard({
  wsId,
  document,
}: {
  wsId: string;
  document: DocsListItem;
}) {
  const t = useTranslations('docs-app');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const name = document.name || t('untitled');
  const remove = useMutation({
    mutationFn: () => deleteWorkspaceDocument(wsId, document.id),
    onSuccess: () => {
      toast.success(t('deleted'));
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
      void queryClient.invalidateQueries({
        queryKey: documentHierarchyQueryKey(wsId),
      });
    },
    onError: () => toast.error(t('delete_failed')),
  });

  return (
    <li className="relative flex items-center gap-3 px-3 py-2.5 transition-colors focus-within:bg-muted/50 hover:bg-muted/50">
      <FileText
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <Link
          href={`/${wsId}/${document.id}`}
          className="block truncate font-medium text-foreground text-sm after:absolute after:inset-0 focus-visible:outline-none sm:flex-1"
        >
          {name}
        </Link>
        <span className="block truncate text-muted-foreground text-xs sm:w-40 sm:shrink-0">
          {t('created', {
            time: moment(document.created_at).locale(locale).fromNow(),
          })}
        </span>
      </div>
      {document.is_public && (
        <Globe2
          className="size-4 shrink-0 text-muted-foreground"
          aria-label={t('visibility_public')}
          role="img"
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative z-10 size-8 shrink-0"
            aria-label={t('actions', { name })}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setConfirming(true)}>
            <Trash2 className="size-4" />
            {t('delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('delete_description', { name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              {t('cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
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
    </li>
  );
}
