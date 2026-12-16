'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, TriangleAlert } from '@tuturuuu/icons';
import {
  createSharedMailbox,
  type MailBootstrapResponse,
  type MailMailbox,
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
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  CREATE_ERROR_CODES,
  knownErrorCode,
  MAX_DISPLAY_NAME,
  parseSharedMailboxAddress,
  SHARED_MAILBOX_DOMAIN,
  withCreatedMailbox,
} from './mail-shared-mailbox-model';

/** Creates a shared `@tuturuuu.com` mailbox and hands the result back. */
export function MailCreateSharedMailboxDialog({
  onCreated,
  onOpenChange,
  open,
  workspaceId,
}: {
  onCreated: (mailbox: MailMailbox) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  workspaceId: string;
}) {
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      {open ? (
        <CreateSharedMailboxForm
          onClose={() => onOpenChange(false)}
          onCreated={onCreated}
          workspaceId={workspaceId}
        />
      ) : null}
    </Dialog>
  );
}

function CreateSharedMailboxForm({
  onClose,
  onCreated,
  workspaceId,
}: {
  onClose: () => void;
  onCreated: (mailbox: MailMailbox) => void;
  workspaceId: string;
}) {
  const t = useTranslations('mail.shared_mailbox_create');
  const client = useQueryClient();
  const addressId = useId();
  const nameId = useId();
  const errorId = useId();
  const [address, setAddress] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [touched, setTouched] = useState(false);
  const parsed = parseSharedMailboxAddress(address);
  const create = useMutation({
    mutationFn: (payload: { address: string; displayName?: string }) =>
      createSharedMailbox(workspaceId, payload),
    onSuccess: async ({ mailbox }) => {
      client.setQueryData<MailBootstrapResponse>(
        ['mail', workspaceId, 'bootstrap'],
        (data) => withCreatedMailbox(data, mailbox)
      );
      onCreated(mailbox);
      toast.success(t('created', { address: mailbox.address }));
      onClose();
      await client.invalidateQueries({ queryKey: ['mail', workspaceId] });
    },
  });
  const serverCode = knownErrorCode(create.error, CREATE_ERROR_CODES);
  const fieldError =
    touched && parsed.kind !== 'valid' ? t(`address_${parsed.kind}`) : null;
  const serverError = create.error
    ? serverCode
      ? t(`error_${serverCode}`)
      : t('error_generic')
    : null;
  const pending = create.isPending;

  return (
    <DialogContent
      className="sm:max-w-md"
      onEscapeKeyDown={(event) => {
        if (pending) event.preventDefault();
      }}
      onInteractOutside={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-4"
        id={`${addressId}-form`}
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          if (parsed.kind !== 'valid' || pending) return;
          const name = displayName.trim();
          create.mutate({
            address: parsed.address,
            ...(name ? { displayName: name } : {}),
          });
        }}
      >
        <div className="space-y-2">
          <Label htmlFor={addressId}>{t('address')}</Label>
          <div className="flex items-center gap-2">
            <Input
              aria-describedby={fieldError ? errorId : undefined}
              aria-invalid={Boolean(fieldError)}
              autoCapitalize="none"
              autoComplete="off"
              autoFocus
              className="min-w-0 flex-1"
              disabled={pending}
              id={addressId}
              onBlur={() => setTouched(Boolean(address.trim()))}
              onChange={(event) => {
                setAddress(event.target.value);
                if (create.error) create.reset();
              }}
              placeholder={t('address_placeholder')}
              spellCheck={false}
              value={address}
            />
            <span className="shrink-0 text-muted-foreground text-sm">
              @{SHARED_MAILBOX_DOMAIN}
            </span>
          </div>
          {fieldError ? (
            <p className="text-destructive text-sm" id={errorId}>
              {fieldError}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor={nameId}>{t('display_name')}</Label>
          <Input
            disabled={pending}
            id={nameId}
            maxLength={MAX_DISPLAY_NAME}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder={t('display_name_placeholder')}
            value={displayName}
          />
        </div>
        {serverError ? (
          <p
            className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive text-sm"
            role="alert"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            <span>{serverError}</span>
          </p>
        ) : null}
      </form>
      <DialogFooter>
        <Button
          disabled={pending}
          onClick={onClose}
          type="button"
          variant="outline"
        >
          {t('cancel')}
        </Button>
        <Button
          disabled={pending || (touched && parsed.kind !== 'valid')}
          form={`${addressId}-form`}
          type="submit"
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('submit')}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
