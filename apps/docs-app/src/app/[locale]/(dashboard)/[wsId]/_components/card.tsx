'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { documentHierarchyQueryKey } from '@tuturuuu/docs-core/hierarchy';
import { FileText, MoreHorizontal, Trash2 } from '@tuturuuu/icons';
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
import { Card } from '@tuturuuu/ui/card';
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
    // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
    <Card className="relative flex items-start gap-2 p-4 transition-shadow hover:shadow-md">
      <div className="min-w-0 flex-1">
        <Link
          href={`/${wsId}/${document.id}`}
          className="line-clamp-2 font-semibold text-base text-foreground leading-tight after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-1 focus-visible:after:ring-ring"
        >
          {name}
        </Link>
        <p className="mt-2 flex items-center gap-1 text-muted-foreground text-xs">
          <FileText className="size-3 shrink-0" />
          <span className="truncate">
            {t('created', {
              time: moment(document.created_at).locale(locale).fromNow(),
            })}
          </span>
        </p>
      </div>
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
    </Card>
  );
}
