'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Trash2, TriangleAlert } from '@tuturuuu/icons';
import {
  deleteSharedMailbox,
  type MailBootstrapResponse,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  DELETE_ERROR_CODES,
  knownErrorCode,
  withoutMailbox,
} from './mail-shared-mailbox-model';

/**
 * Deletes a shared mailbox. Its address then falls back to the domain's
 * catch-all routing.
 */
export function MailSharedMailboxDangerZone({
  address,
  mailboxId,
  onDeleted,
  workspaceId,
}: {
  address: string;
  mailboxId: string;
  onDeleted?: () => void;
  workspaceId: string;
}) {
  const t = useTranslations('mail.shared_mailbox_delete');
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteSharedMailbox(workspaceId, mailboxId),
    onSuccess: async () => {
      setConfirming(false);
      // Leave the mailbox before it disappears from discovery, so selection
      // does not treat it as revoked access.
      onDeleted?.();
      client.setQueryData<MailBootstrapResponse>(
        ['mail', workspaceId, 'bootstrap'],
        (data) => withoutMailbox(data, mailboxId)
      );
      toast.success(t('deleted', { address }));
      await client.invalidateQueries({ queryKey: ['mail', workspaceId] });
    },
  });
  const code = knownErrorCode(remove.error, DELETE_ERROR_CODES);
  const error = remove.error
    ? code
      ? t(`error_${code}`)
      : t('error_generic')
    : null;

  return (
    <SettingsSection title={t('section_title')}>
      <SettingItemTab description={t('row_description')} title={t('title')}>
        <Button
          onClick={() => {
            remove.reset();
            setConfirming(true);
          }}
          variant="destructive"
        >
          <Trash2 className="size-4" />
          {t('action')}
        </Button>
      </SettingItemTab>
      {error && !confirming ? (
        <SettingsSectionMessage
          icon={<TriangleAlert className="size-4 shrink-0" />}
          tone="error"
        >
          {error}
        </SettingsSectionMessage>
      ) : null}
      <Dialog
        onOpenChange={(open) => {
          if (!remove.isPending) setConfirming(open);
        }}
        open={confirming}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('confirm_title', { address })}</DialogTitle>
            <DialogDescription>
              {t('confirm_description', { address })}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p
              className="flex items-start gap-2 text-destructive text-sm"
              role="alert"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </p>
          ) : null}
          <DialogFooter>
            <Button
              disabled={remove.isPending}
              onClick={() => setConfirming(false)}
              type="button"
              variant="outline"
            >
              {t('cancel')}
            </Button>
            <Button
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
              type="button"
              variant="destructive"
            >
              {remove.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : null}
              {t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
