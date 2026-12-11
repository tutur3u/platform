'use client';

import { AlertTriangle, Trash2 } from '@tuturuuu/icons';
import {
  deleteWorkspaceApiKey,
  InternalApiError,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiKeyTableRow } from './api-key-table-row';

interface Props {
  apiKey: ApiKeyTableRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function DeleteDialog({ apiKey, open, onOpenChange }: Props) {
  const t = useTranslations('ws-api-keys');
  const router = useRouter();
  const [isDeleting, setIsDeleting] = useState(false);
  const [removalPending, setRemovalPending] = useState(false);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setRemovalPending(false);
    onOpenChange(nextOpen);
  };

  const finishDelete = () => {
    toast.success(t('delete_success'));
    handleOpenChange(false);
    router.refresh();
  };

  const handleDelete = async () => {
    setIsDeleting(true);

    try {
      const result = await deleteWorkspaceApiKey(apiKey.ws_id, apiKey.id);
      if (result.revoked) {
        setRemovalPending(true);
        toast.warning(t('delete_pending_title'));
        router.refresh();
      } else {
        finishDelete();
      }
    } catch (error) {
      const apiError: InternalApiError | null =
        error instanceof InternalApiError ? error : null;
      // Only the delete handler's coded absence confirms removal on retry.
      if (
        removalPending &&
        apiError?.status === 404 &&
        apiError.code === 'WORKSPACE_API_KEY_NOT_FOUND'
      ) {
        finishDelete();
      } else {
        toast.error(t('delete_failed'), {
          description: apiError?.message ?? t('common.error'),
        });
      }
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2 className="h-5 w-5 text-dynamic-red" />
            {t('delete_key')}
          </DialogTitle>
          <DialogDescription>{t('delete_confirm_message')}</DialogDescription>
        </DialogHeader>

        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-dynamic-red/20 bg-dynamic-red/10 p-3 text-dynamic-red"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold">
              {removalPending
                ? t('delete_pending_title')
                : t('delete_warning_title')}
            </p>
            <p>
              {removalPending
                ? t('delete_pending_description')
                : t('delete_warning_description')}
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/50 p-3">
          <div className="mb-1 font-medium text-sm">{t('key_details')}</div>
          <div className="space-y-1 text-muted-foreground text-sm">
            <div>
              <span className="font-medium">{t('name')}:</span> {apiKey.name}
            </div>
            {apiKey.description && (
              <div>
                <span className="font-medium">{t('description_label')}:</span>{' '}
                {apiKey.description}
              </div>
            )}
            {apiKey.key_prefix && (
              <div>
                <span className="font-medium">{t('key_prefix')}:</span>{' '}
                <code className="font-mono">{apiKey.key_prefix}...</code>
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={isDeleting}
          >
            {removalPending ? t('common.close') : t('common.cancel')}
          </Button>
          <Button
            onClick={handleDelete}
            disabled={isDeleting}
            variant="destructive"
          >
            {isDeleting
              ? t('deleting')
              : removalPending
                ? t('retry_removal')
                : t('delete_key')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
