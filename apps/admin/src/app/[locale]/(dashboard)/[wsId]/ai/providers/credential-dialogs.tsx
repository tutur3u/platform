'use client';

import { Loader2 } from '@tuturuuu/icons';
import {
  AI_PROVIDER_CREDENTIAL_PROVIDERS,
  type AiProviderCredentialProvider,
  type AiProviderCredentialSummary,
  type CreateAiProviderCredentialPayload,
  createAiProviderCredential,
  type RotateAiProviderCredentialPayload,
  rotateAiProviderCredential,
} from '@tuturuuu/internal-api/infrastructure';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import {
  buildCredentialInput,
  type CredentialDraft,
  type CredentialDraftError,
  clearCredentialSecrets,
  EMPTY_CREDENTIAL_DRAFT,
} from './credential-draft';
import { CredentialFields } from './credential-fields';
import { getProviderSlot, type ProviderSlotView } from './provider-slots';
import {
  type CredentialFeedbackKind,
  getCredentialErrorKind,
  getOutcomeFeedbackKind,
  useSecretMutation,
} from './use-provider-credentials';

type Feedback =
  | { kind: 'none' }
  | { kind: 'display_name_required' }
  | { error: CredentialDraftError; kind: 'draft' }
  | { error: CredentialFeedbackKind; kind: 'server' };

const NO_FEEDBACK: Feedback = { kind: 'none' };

function ServerError({ feedback }: { feedback: Feedback }) {
  const t = useTranslations('ai-providers-admin.errors');
  if (feedback.kind !== 'server') return null;
  return (
    <p className="text-destructive text-sm" role="alert">
      {t(feedback.error)}
    </p>
  );
}

function SecretDialogFrame({
  children,
  description,
  isPending,
  onClose,
  onSubmit,
  open,
  submitLabel,
  title,
}: {
  children: ReactNode;
  description: string;
  isPending: boolean;
  onClose: () => void;
  onSubmit: () => void;
  open: boolean;
  submitLabel: string;
  title: string;
}) {
  const t = useTranslations('ai-providers-admin.actions');
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!isPending) onSubmit();
  };
  return (
    <Dialog
      onOpenChange={(next) => !next && !isPending && onClose()}
      open={open}
    >
      <DialogContent className="sm:max-w-lg">
        <form autoComplete="off" className="space-y-4" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <DialogFooter>
            <Button
              disabled={isPending}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              {t('cancel')}
            </Button>
            <Button disabled={isPending} type="submit">
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreateCredentialDialog({
  onClose,
  open,
  slots,
}: {
  onClose: () => void;
  open: boolean;
  slots: Partial<Record<AiProviderCredentialProvider, ProviderSlotView>>;
}) {
  const t = useTranslations('ai-providers-admin');
  const id = useId();
  const [provider, setProvider] =
    useState<AiProviderCredentialProvider>('google_ai_studio');
  const [displayName, setDisplayName] = useState('');
  const [draft, setDraft] = useState<CredentialDraft>(EMPTY_CREDENTIAL_DRAFT);
  const [feedback, setFeedback] = useState<Feedback>(NO_FEEDBACK);

  const close = () => {
    setProvider('google_ai_studio');
    setDisplayName('');
    setDraft(EMPTY_CREDENTIAL_DRAFT);
    setFeedback(NO_FEEDBACK);
    onClose();
  };

  const mutation = useSecretMutation<CreateAiProviderCredentialPayload>({
    onError: (error) =>
      setFeedback({ error: getCredentialErrorKind(error), kind: 'server' }),
    onSuccess: (result) => {
      const failure = getOutcomeFeedbackKind(result);
      if (failure) return setFeedback({ error: failure, kind: 'server' });
      toast.success(
        result.replayed ? t('toasts.replayed') : t('toasts.created')
      );
      close();
    },
    run: createAiProviderCredential,
  });

  const submit = () => {
    const name = displayName.trim();
    if (!name) return setFeedback({ kind: 'display_name_required' });
    const input = buildCredentialInput(provider, draft);
    if (!input.ok) return setFeedback({ error: input.error, kind: 'draft' });
    setDraft(clearCredentialSecrets(draft));
    setFeedback(NO_FEEDBACK);
    mutation.submit({
      credential: input.credential,
      displayName: name,
      // Each provider slot fences its own epoch, including a managed slot
      // that has no visible credential yet.
      expectedEpoch: getProviderSlot(slots, provider).epoch,
      provider,
    });
  };

  const nameInvalid = feedback.kind === 'display_name_required';
  return (
    <SecretDialogFrame
      description={t('create.description')}
      isPending={mutation.isPending}
      onClose={close}
      onSubmit={submit}
      open={open}
      submitLabel={t('actions.add')}
      title={t('create.title')}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-provider`}>{t('fields.provider')}</Label>
          <Select
            disabled={mutation.isPending}
            onValueChange={(value) => {
              setProvider(value as AiProviderCredentialProvider);
              setDraft(EMPTY_CREDENTIAL_DRAFT);
              setFeedback(NO_FEEDBACK);
            }}
            value={provider}
          >
            <SelectTrigger className="w-full" id={`${id}-provider`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AI_PROVIDER_CREDENTIAL_PROVIDERS.map((value) => (
                <SelectItem key={value} value={value}>
                  {t(`providers.${value}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>{t('fields.display_name')}</Label>
          <Input
            aria-describedby={nameInvalid ? `${id}-name-error` : undefined}
            aria-invalid={nameInvalid || undefined}
            disabled={mutation.isPending}
            id={`${id}-name`}
            maxLength={120}
            onChange={(event) => setDisplayName(event.target.value)}
            value={displayName}
          />
          {nameInvalid && (
            <p
              className="text-destructive text-sm"
              id={`${id}-name-error`}
              role="alert"
            >
              {t('validation.display_name_required')}
            </p>
          )}
        </div>
      </div>
      <CredentialFields
        disabled={mutation.isPending}
        draft={draft}
        error={feedback.kind === 'draft' ? feedback.error : null}
        onChange={setDraft}
        provider={provider}
      />
      <ServerError feedback={feedback} />
    </SecretDialogFrame>
  );
}

export function RotateCredentialDialog({
  credential,
  onClose,
}: {
  credential: AiProviderCredentialSummary | null;
  onClose: () => void;
}) {
  const t = useTranslations('ai-providers-admin');
  const [draft, setDraft] = useState<CredentialDraft>(EMPTY_CREDENTIAL_DRAFT);
  const [feedback, setFeedback] = useState<Feedback>(NO_FEEDBACK);

  const close = () => {
    setDraft(EMPTY_CREDENTIAL_DRAFT);
    setFeedback(NO_FEEDBACK);
    onClose();
  };

  const mutation = useSecretMutation<
    RotateAiProviderCredentialPayload & { id: string }
  >({
    onError: (error) =>
      setFeedback({ error: getCredentialErrorKind(error), kind: 'server' }),
    onSuccess: (result) => {
      const failure = getOutcomeFeedbackKind(result);
      if (failure) return setFeedback({ error: failure, kind: 'server' });
      toast.success(
        result.replayed ? t('toasts.replayed') : t('toasts.rotated')
      );
      close();
    },
    run: ({ id, ...payload }, idempotencyKey) =>
      rotateAiProviderCredential(id, payload, idempotencyKey),
  });

  const submit = () => {
    if (!credential) return;
    const input = buildCredentialInput(credential.provider, draft);
    if (!input.ok) return setFeedback({ error: input.error, kind: 'draft' });
    setDraft(clearCredentialSecrets(draft));
    setFeedback(NO_FEEDBACK);
    mutation.submit({
      credential: input.credential,
      expectedEpoch: credential.epoch,
      expectedRevision: credential.revision,
      expectedSecretRevision: credential.secretRevision,
      id: credential.id,
    });
  };

  return (
    <SecretDialogFrame
      description={t('rotate.description', {
        name: credential?.displayName ?? '',
      })}
      isPending={mutation.isPending}
      onClose={close}
      onSubmit={submit}
      open={credential !== null}
      submitLabel={t('actions.rotate')}
      title={t('rotate.title')}
    >
      {credential && (
        <CredentialFields
          disabled={mutation.isPending}
          draft={draft}
          error={feedback.kind === 'draft' ? feedback.error : null}
          onChange={setDraft}
          provider={credential.provider}
        />
      )}
      <ServerError feedback={feedback} />
    </SecretDialogFrame>
  );
}
