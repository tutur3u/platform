'use client';

import {
  WORKSPACE_AI_PROVIDER_KEY_NOT_STORED,
  type WorkspaceAiProvider,
  type WorkspaceAiProviderKey,
} from '@tuturuuu/internal-api/ai-provider-keys';
import { InternalApiError } from '@tuturuuu/internal-api/client';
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
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { PROVIDER_NAMES } from './labels';
import {
  useAiProviderKeyErrorMessage,
  useAiProviderKeyMutations,
} from './use-ai-provider-keys';

export type ProviderKeyDialog =
  | { kind: 'save'; provider: WorkspaceAiProvider; replacing: boolean }
  | { kind: 'settings'; key: WorkspaceAiProviderKey };

export function ProviderKeyRow({
  wsId,
  provider,
  current,
  available,
  removalAvailable,
  onOpen,
}: {
  wsId: string;
  provider: WorkspaceAiProvider;
  current: WorkspaceAiProviderKey | undefined;
  available: boolean;
  removalAvailable: boolean;
  onOpen: (dialog: ProviderKeyDialog) => void;
}) {
  const t = useTranslations('ai-provider-keys');
  const [confirming, setConfirming] = useState(false);
  const nameId = useId();
  const { remove, test } = useAiProviderKeyMutations(wsId);
  const errorMessage = useAiProviderKeyErrorMessage();
  const name = PROVIDER_NAMES[provider];
  const busy = remove.isPending || test.isPending;

  const runTest = () =>
    test.mutate(provider, {
      onError: (error) => toast.error(errorMessage(error)),
      onSuccess: (result) =>
        result.ok
          ? toast.success(t('test_passed', { ms: result.latencyMs }))
          : toast.error(t('failed', { provider: name })),
    });

  const runRemove = () =>
    remove.mutate(provider, {
      onError: (error) => {
        if (
          error instanceof InternalApiError &&
          error.code === WORKSPACE_AI_PROVIDER_KEY_NOT_STORED
        )
          toast.info(t('no_stored_key', { provider: name }));
        else toast.error(errorMessage(error));
      },
      onSuccess: () => {
        setConfirming(false);
        // With keys unavailable the row looks the same afterwards.
        if (!available) toast.success(t('events.revoked', { provider: name }));
      },
    });

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-5"
      data-slot="settings-row"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-sm" id={nameId}>
            {name}
          </span>
          {current ? (
            <Badge variant={current.status === 'active' ? 'success' : 'error'}>
              {t(`status.${current.status}`)}
            </Badge>
          ) : (
            available && <Badge variant="outline">{t('status.not_set')}</Badge>
          )}
        </div>
        {current?.last4 && (
          <p className="font-mono text-muted-foreground text-sm">
            •••• {current.last4}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {current ? (
          <>
            {available && (
              <>
                <Button
                  disabled={busy}
                  onClick={runTest}
                  size="sm"
                  variant="outline"
                >
                  {t('test')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => onOpen({ key: current, kind: 'settings' })}
                  size="sm"
                  variant="outline"
                >
                  {t('settings')}
                </Button>
                <Button
                  disabled={busy}
                  onClick={() =>
                    onOpen({ kind: 'save', provider, replacing: true })
                  }
                  size="sm"
                  variant="outline"
                >
                  {t('replace')}
                </Button>
              </>
            )}
            {removalAvailable && (
              <Button
                disabled={busy}
                onClick={() => setConfirming(true)}
                size="sm"
                variant="destructive"
              >
                {t('remove')}
              </Button>
            )}
          </>
        ) : available ? (
          <Button
            onClick={() => onOpen({ kind: 'save', provider, replacing: false })}
            size="sm"
          >
            {t('add')}
          </Button>
        ) : (
          // The list carries no keys while unavailable, so removal is offered
          // without knowing whether one is stored.
          removalAvailable && (
            <Button
              aria-describedby={nameId}
              disabled={busy}
              onClick={() => setConfirming(true)}
              size="sm"
              variant="destructive"
            >
              {t('remove_stored')}
            </Button>
          )
        )}
      </div>
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('remove_title', { provider: name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('remove_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={runRemove}>
              {t('remove')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
