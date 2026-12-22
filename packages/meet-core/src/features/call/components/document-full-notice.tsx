'use client';

import { TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';

/** Shown while the document is too large to store this person's edits. */
export function DocumentFullNotice() {
  const t = useTranslations('meet.collaboration');
  return (
    <div className="shrink-0 px-4 pt-3">
      <Alert variant="warning">
        <TriangleAlert className="size-4" />
        <AlertTitle>{t('document_full_title')}</AlertTitle>
        <AlertDescription>{t('document_full')}</AlertDescription>
      </Alert>
    </div>
  );
}

/** Asks before leaving a document whose edits are held in its editor. */
export function LeaveDocumentDialog({
  title,
  open,
  onStay,
  onLeave,
}: {
  title: string;
  open: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  const t = useTranslations('meet.call.stage_layout');
  return (
    <Dialog open={open} onOpenChange={onStay}>
      <DialogContent role="alertdialog" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t('close_unsaved_title')}</DialogTitle>
          <DialogDescription>
            {t('close_unsaved_description', { title })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t('keep_editing')}
            </Button>
          </DialogClose>
          <Button type="button" variant="destructive" onClick={onLeave}>
            {t('close_unsaved')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
