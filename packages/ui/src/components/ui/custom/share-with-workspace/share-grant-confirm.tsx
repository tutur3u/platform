'use client';

import { useTranslations } from 'next-intl';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../alert-dialog';

interface ShareGrantConfirmProps {
  /** Display name of the resolved workspace; null closes the dialog. */
  workspaceName: string | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Confirms a workspace reached by pasted ID. It shows only the workspace's
 * display name, so a lookup reveals nothing beyond what the sharer confirms.
 */
export function ShareGrantConfirm({
  workspaceName,
  pending,
  onCancel,
  onConfirm,
}: ShareGrantConfirmProps) {
  const t = useTranslations('share-with-workspace');
  return (
    <AlertDialog
      open={workspaceName !== null}
      onOpenChange={(open) => !open && !pending && onCancel()}
    >
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('confirm_title')}</AlertDialogTitle>
          <AlertDialogDescription>
            <span className="break-words font-medium text-foreground">
              {workspaceName}
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {t('cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            {t('submit')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
