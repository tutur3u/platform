'use client';

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export function LogoutAllButton({
  logoutAll,
  disabled,
  savedAccounts,
  hideTrigger,
}: {
  logoutAll: () => Promise<void>;
  disabled?: boolean;
  savedAccounts?: boolean;
  hideTrigger?: boolean;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    if (failed) {
      setFailed(false);
      return;
    }
    setPending(true);
    try {
      await logoutAll();
      setFailed(false);
      setOpen(false);
    } catch {
      setFailed(true);
      setOpen(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {!hideTrigger && (
        <AlertDialogTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant={savedAccounts ? 'link' : 'outline'}
            disabled={disabled || pending}
          >
            {savedAccounts
              ? t('account_switcher.logout_all_remove')
              : t('account_switcher.logout_all')}
          </Button>
        </AlertDialogTrigger>
      )}
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          if (pending) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t('account_switcher.logout_all')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('account_switcher.logout_all_confirm')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failed && <p role="alert">{t('account_switcher.logout_all_error')}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <Button
            type="button"
            disabled={pending || disabled}
            onClick={confirm}
          >
            {pending
              ? t('account_switcher.please_wait')
              : failed
                ? t('account_switcher.logout_all_retry')
                : t('account_switcher.logout_all')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
