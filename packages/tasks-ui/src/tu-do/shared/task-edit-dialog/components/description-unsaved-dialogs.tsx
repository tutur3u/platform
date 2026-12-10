'use client';

import { useTranslations } from 'next-intl';
import { DescriptionOverflowWarningDialog } from '../../description-overflow-warning-dialog';

interface UnsavedDescriptionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

/** Close was asked while the description's latest save is unconfirmed. */
export function DescriptionCloseFailedDialog({
  open,
  onOpenChange,
  onConfirm,
}: UnsavedDescriptionDialogProps) {
  const t = useTranslations('ws-task-boards.dialog');
  return (
    <DescriptionOverflowWarningDialog
      open={open}
      onOpenChange={onOpenChange}
      onConfirmClose={onConfirm}
      title={
        t.has('description_close_failed_title')
          ? t('description_close_failed_title')
          : 'Task description is still syncing'
      }
      description={
        t.has('description_close_failed_description')
          ? t('description_close_failed_description')
          : 'The latest description changes have not been confirmed on the server yet. You can wait and try closing again, or close now without saving those description changes.'
      }
      cancelLabel={
        t.has('description_overflow_close_warning_cancel')
          ? t('description_overflow_close_warning_cancel')
          : 'Go back and edit'
      }
      confirmLabel={
        t.has('description_overflow_close_warning_confirm')
          ? t('description_overflow_close_warning_confirm')
          : 'Close without saving description'
      }
      warningMessage={
        t.has('description_close_failed_warning')
          ? t('description_close_failed_warning')
          : 'Unconfirmed description changes may be lost if you close now.'
      }
    />
  );
}

/** Reload was asked while the description's latest save is unconfirmed. */
export function DescriptionReloadUnsavedDialog({
  open,
  onOpenChange,
  onConfirm,
}: UnsavedDescriptionDialogProps) {
  const t = useTranslations('ws-task-boards.dialog');
  return (
    <DescriptionOverflowWarningDialog
      open={open}
      onOpenChange={onOpenChange}
      onConfirmClose={onConfirm}
      title={t('reload_unsaved_title')}
      description={t('reload_unsaved_description')}
      cancelLabel={t('reload_unsaved_cancel')}
      confirmLabel={t('reload_unsaved_confirm')}
      warningMessage={t('reload_unsaved_warning')}
    />
  );
}
