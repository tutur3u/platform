'use client';

import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';

export function ConfirmDeleteDialog({
  description,
  name,
  onClose,
  onConfirm,
  pending,
}: {
  description: string;
  name: string;
  onClose: () => void;
  onConfirm: () => void;
  pending: boolean;
}) {
  const t = useTranslations('teachMarking');
  const common = useTranslations('common');
  return (
    <Dialog onOpenChange={(open) => !open && !pending && onClose()} open>
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {t('delete_title', { name })}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button disabled={pending} onClick={onClose} variant="outline">
            {common('cancel')}
          </Button>
          <Button disabled={pending} onClick={onConfirm} variant="destructive">
            {common('delete')}
          </Button>
        </DialogFooter>
      </LocalizedDialogContent>
    </Dialog>
  );
}
