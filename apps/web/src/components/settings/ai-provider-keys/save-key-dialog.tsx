'use client';

import type { WorkspaceAiProvider } from '@tuturuuu/internal-api/ai-provider-keys';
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
import { type FormEvent, useId, useState } from 'react';
import { PROVIDER_NAMES } from './labels';
import {
  useAiProviderKeyErrorMessage,
  useAiProviderKeyMutations,
} from './use-ai-provider-keys';

/**
 * Add or replace a key. The key lives only in this field's state until the
 * save request; it is cleared on submit, close and success, and is never
 * echoed back.
 */
export function SaveKeyDialog({
  wsId,
  provider,
  replacing,
  onClose,
}: {
  wsId: string;
  provider: WorkspaceAiProvider;
  replacing: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('ai-provider-keys');
  const inputId = useId();
  const [apiKey, setApiKey] = useState('');
  const { save } = useAiProviderKeyMutations(wsId);
  const errorMessage = useAiProviderKeyErrorMessage();
  const name = PROVIDER_NAMES[provider];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = apiKey.trim();
    setApiKey('');
    if (!value) return;
    save.submit(
      { apiKey: value, provider },
      {
        onSuccess: () => {
          toast.success(t('saved', { provider: name }));
          onClose();
        },
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form className="space-y-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {replacing
                ? t('replace_title', { provider: name })
                : t('add_title', { provider: name })}
            </DialogTitle>
            <DialogDescription>
              {t('provider_note', { provider: name })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={inputId}>{t('key_label')}</Label>
            <Input
              autoComplete="off"
              autoFocus
              id={inputId}
              onChange={(event) => setApiKey(event.target.value)}
              spellCheck={false}
              type="password"
              value={apiKey}
            />
            {save.error && (
              <p className="text-destructive text-sm" role="alert">
                {errorMessage(save.error)}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button onClick={onClose} type="button" variant="outline">
              {t('cancel')}
            </Button>
            <Button disabled={save.isPending || !apiKey.trim()} type="submit">
              {save.isPending ? t('validating') : t('save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
