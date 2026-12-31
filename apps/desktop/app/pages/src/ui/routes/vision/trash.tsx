import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from '@tuturuuu/icons/lucide';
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
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { VisionRow } from '../../../../../src/shared/vision/calls';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { showDate } from '../../lib/dates';
import { bringItemBack, itemsKey } from '../../office/calls';
import { GoLink } from '../../office/go-link';
import { useWhy } from '../../office/item-page';
import { eraseBoard, trashKey, trashQuery } from './calls';

/** The deleted boards, with a way back for each. */
export function Trash() {
  const { t, language } = useI18n();
  const reason = useWhy();
  const client = useQueryClient();
  const { data: rows, isError, refetch } = useQuery(trashQuery);
  const [asked, setAsked] = useState<VisionRow>();
  const settled = {
    onError: (error: Error) => void toast.error(reason(error)),
    // Also after a failure: the answer may have been lost, and not the change.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: trashKey });
      void client.invalidateQueries({ queryKey: itemsKey('vision') });
    },
  };
  const back = useMutation({
    mutationFn: (id: string) => bringItemBack('vision', id),
    onSuccess: () => void toast(t('vision.broughtBack')),
    ...settled,
  });
  const erase = useMutation({ mutationFn: eraseBoard, ...settled });
  const isBusy = back.isPending || erase.isPending;
  const nameOf = ({ title }: VisionRow) =>
    title.trim() || t('office.untitled');
  const leave = (
    <Button asChild variant="outline">
      <GoLink to="/vision">{t('vision.back')}</GoLink>
    </Button>
  );
  if (isError)
    return (
      <div className="mx-auto w-full max-w-lg p-6">
        <EmptyState
          page
          icon={Trash2}
          title={t('office.notOpened')}
          hint={t('office.why.failed')}
        >
          <Button onClick={() => void refetch()}>{t('app.retry')}</Button>
          {leave}
        </EmptyState>
      </div>
    );
  if (!rows) return <Loading className="p-6" />;
  if (!rows.length)
    return (
      <div className="mx-auto w-full max-w-lg p-6">
        <EmptyState
          page
          icon={Trash2}
          title={t('vision.trashNone')}
          hint={t('vision.trashHint')}
        >
          {leave}
        </EmptyState>
      </div>
    );
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto font-semibold text-lg">{t('vision.trash')}</h1>
        {leave}
      </div>
      <p className="text-muted-foreground text-sm">{t('vision.trashHint')}</p>
      <ul className="divide-y rounded-xl border">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-2 p-3">
            <div className="mr-auto min-w-0">
              <p className="truncate font-medium text-sm">{nameOf(row)}</p>
              {row.deleted_at && (
                <p className="text-muted-foreground text-xs">
                  {showDate(row.deleted_at, language, 'minutes')}
                </p>
              )}
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={isBusy}
              aria-label={`${t('vision.bringBack')}: ${nameOf(row)}`}
              onClick={() => back.mutate(row.id)}
            >
              {t('vision.bringBack')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={isBusy}
              aria-label={`${t('vision.erase')}: ${nameOf(row)}`}
              onClick={() => setAsked(row)}
            >
              {t('vision.erase')}
            </Button>
          </li>
        ))}
      </ul>
      <AlertDialog
        open={Boolean(asked)}
        onOpenChange={(open) => {
          if (!open) setAsked(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('vision.eraseTitle', { name: asked ? nameOf(asked) : '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('vision.eraseText')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => asked && erase.mutate(asked.id)}
            >
              {t('vision.erase')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
