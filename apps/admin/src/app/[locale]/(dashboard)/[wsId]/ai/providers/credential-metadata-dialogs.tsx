'use client';

import { useMutation } from '@tanstack/react-query';
import { Loader2 } from '@tuturuuu/icons';
import {
  type AiProviderCredentialSummary,
  renameAiProviderCredential,
} from '@tuturuuu/internal-api/infrastructure';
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { newIdempotencyKey } from './credential-draft';
import {
  type CredentialErrorKind,
  getCredentialErrorKind,
  useInvalidateProviderCredentials,
} from './use-provider-credentials';

export function RenameCredentialDialog({
  credential,
  onClose,
}: {
  credential: AiProviderCredentialSummary | null;
  onClose: () => void;
}) {
  // Remount per credential so the field starts from that row's name.
  return credential ? (
    <RenameCredentialForm
      credential={credential}
      key={`${credential.id}:${credential.revision}`}
      onClose={onClose}
    />
  ) : null;
}

function RenameCredentialForm({
  credential,
  onClose,
}: {
  credential: AiProviderCredentialSummary;
  onClose: () => void;
}) {
  const t = useTranslations('ai-providers-admin');
  const id = useId();
  const invalidate = useInvalidateProviderCredentials();
  const [displayName, setDisplayName] = useState(credential.displayName);
  const [error, setError] = useState<
    CredentialErrorKind | 'display_name_required' | null
  >(null);

  const mutation = useMutation({
    mutationFn: ({
      idempotencyKey,
      name,
    }: {
      idempotencyKey: string;
      name: string;
    }) =>
      renameAiProviderCredential(
        credential.id,
        {
          displayName: name,
          expectedEpoch: credential.epoch,
          expectedRevision: credential.revision,
        },
        idempotencyKey
      ),
    onError: (mutationError) => setError(getCredentialErrorKind(mutationError)),
    onSettled: () => invalidate(),
    onSuccess: () => {
      toast.success(t('toasts.renamed'));
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    const name = displayName.trim();
    if (!name) return setError('display_name_required');
    if (name === credential.displayName) return onClose();
    setError(null);
    mutation.mutate({ idempotencyKey: newIdempotencyKey(), name });
  };

  const message =
    error === 'display_name_required'
      ? t('validation.display_name_required')
      : error
        ? t(`errors.${error}`)
        : null;

  return (
    <Dialog
      onOpenChange={(next) => !next && !mutation.isPending && onClose()}
      open
    >
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{t('rename.title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>{t('fields.display_name')}</Label>
            <Input
              aria-describedby={message ? `${id}-error` : undefined}
              aria-invalid={error === 'display_name_required' || undefined}
              disabled={mutation.isPending}
              id={`${id}-name`}
              maxLength={120}
              onChange={(event) => setDisplayName(event.target.value)}
              value={displayName}
            />
            {message && (
              <p
                className="text-destructive text-sm"
                id={`${id}-error`}
                role="alert"
              >
                {message}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              disabled={mutation.isPending}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              {t('actions.cancel')}
            </Button>
            <Button disabled={mutation.isPending} type="submit">
              {mutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {t('actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DisableCredentialDialog({
  credential,
  onClose,
  onConfirm,
}: {
  credential: AiProviderCredentialSummary | null;
  onClose: () => void;
  onConfirm: (credential: AiProviderCredentialSummary) => void;
}) {
  const t = useTranslations('ai-providers-admin');
  return (
    <AlertDialog
      onOpenChange={(next) => !next && onClose()}
      open={credential !== null}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('disable.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {credential?.isDefault
              ? t('disable.description_default', {
                  name: credential.displayName,
                })
              : t('disable.description', {
                  name: credential?.displayName ?? '',
                })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (credential) onConfirm(credential);
              onClose();
            }}
            variant="destructive"
          >
            {t('actions.disable')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
