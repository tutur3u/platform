'use client';

import { KeyRound, Loader2, Plus } from '@tuturuuu/icons';
import {
  AI_PROVIDER_CREDENTIAL_PROVIDERS,
  type AiProviderCredentialAction,
  type AiProviderCredentialSummary,
} from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Empty } from '@tuturuuu/ui/empty';
import { FadeIn, LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CredentialAuditSheet } from './credential-audit-sheet';
import {
  CreateCredentialDialog,
  RotateCredentialDialog,
} from './credential-dialogs';
import {
  DisableCredentialDialog,
  RenameCredentialDialog,
} from './credential-metadata-dialogs';
import { type CredentialDialogIntent, CredentialRow } from './credential-row';
import { reconcileProviderCredentials } from './provider-slots';
import {
  getCredentialErrorKind,
  getOutcomeFeedbackKind,
  useProviderCredentialList,
  useProviderCredentialRowAction,
} from './use-provider-credentials';

type DialogState =
  | { kind: 'closed' }
  | { kind: 'create' }
  | { credential: AiProviderCredentialSummary; kind: CredentialDialogIntent };

const ACTION_TOAST = {
  default: 'toasts.defaulted',
  disable: 'toasts.disabled',
  enable: 'toasts.enabled',
  verify: 'toasts.verified',
} as const satisfies Record<AiProviderCredentialAction, string>;

export function AiProvidersClient({ canManage }: { canManage: boolean }) {
  const t = useTranslations('ai-providers-admin');
  const list = useProviderCredentialList();
  const [dialog, setDialog] = useState<DialogState>({ kind: 'closed' });
  const close = () => setDialog({ kind: 'closed' });
  const dialogCredential = (kind: CredentialDialogIntent) =>
    dialog.kind === kind && 'credential' in dialog ? dialog.credential : null;

  const rowAction = useProviderCredentialRowAction({
    onError: (error) =>
      toast.error(t(`errors.${getCredentialErrorKind(error)}`)),
    onSuccess: (result, { action }) => {
      const failure = getOutcomeFeedbackKind(result);
      if (failure) return void toast.error(t(`errors.${failure}`));
      toast.success(
        t(result.replayed ? 'toasts.replayed' : ACTION_TOAST[action])
      );
    },
  });

  const { rows, slots } = reconcileProviderCredentials(list.data?.pages ?? []);
  const hasManagedSlot = Object.values(slots).some((slot) => slot.managed);

  const view = (() => {
    if (list.isPending) return { kind: 'loading' as const };
    if (list.isError && rows.length === 0) return { kind: 'error' as const };
    if (rows.length === 0 && !hasManagedSlot) {
      return { kind: 'empty' as const };
    }
    return { kind: 'ready' as const, stale: list.isError };
  })();

  const body = (() => {
    switch (view.kind) {
      case 'loading':
        return (
          <LoadingRegion srLabel={t('list.loading')}>
            <div className="py-2">
              <SkeletonList rows={3} withTrailing />
            </div>
          </LoadingRegion>
        );
      case 'error':
        return (
          <SettingsSectionMessage
            action={
              <Button
                onClick={() => void list.refetch()}
                size="sm"
                variant="outline"
              >
                {t('actions.retry')}
              </Button>
            }
            tone="error"
          >
            {t('list.error')}
          </SettingsSectionMessage>
        );
      case 'empty':
        return (
          <Empty
            announce
            compact
            description={canManage ? t('list.empty_description') : undefined}
            icon={KeyRound}
            title={t('list.empty')}
          />
        );
      case 'ready':
        return (
          <FadeIn>
            <div className="flex flex-col gap-6">
              {view.stale && (
                <div className="rounded-xl border">
                  <SettingsSectionMessage
                    action={
                      <Button
                        onClick={() => void list.refetch()}
                        size="sm"
                        variant="outline"
                      >
                        {t('actions.retry')}
                      </Button>
                    }
                    tone="error"
                  >
                    {t('list.stale')}
                  </SettingsSectionMessage>
                </div>
              )}
              {AI_PROVIDER_CREDENTIAL_PROVIDERS.map((provider) => {
                const group = rows.filter((row) => row.provider === provider);
                const slot = slots[provider];
                const slotMessage = (() => {
                  if (slot.defaultCredentialId) return null;
                  if (slot.managed) return 'list.managed_no_default' as const;
                  return group.length === 0
                    ? ('list.provider_empty' as const)
                    : ('list.no_default' as const);
                })();
                return (
                  <SettingsSection
                    key={provider}
                    title={t(`providers.${provider}`)}
                  >
                    {slotMessage && (
                      <SettingsSectionMessage
                        tone={slot.managed ? 'default' : 'muted'}
                      >
                        {t(slotMessage)}
                      </SettingsSectionMessage>
                    )}
                    {group.map((credential) => (
                      <CredentialRow
                        canManage={canManage}
                        credential={credential}
                        isBusy={rowAction.pendingId === credential.id}
                        key={credential.id}
                        onAction={rowAction.run}
                        onOpen={(target, kind) =>
                          setDialog({ credential: target, kind })
                        }
                      />
                    ))}
                  </SettingsSection>
                );
              })}
              {list.hasNextPage && (
                <SettingsSectionFooter className="justify-center px-0">
                  <Button
                    disabled={list.isFetchingNextPage}
                    onClick={() => void list.fetchNextPage()}
                    variant="outline"
                  >
                    {list.isFetchingNextPage && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    {t('actions.load_more')}
                  </Button>
                </SettingsSectionFooter>
              )}
            </div>
          </FadeIn>
        );
      default: {
        const exhaustive: never = view;
        return exhaustive;
      }
    }
  })();

  return (
    <>
      <SettingsSection
        action={
          <Button
            disabled={!canManage || list.isPending}
            onClick={() => setDialog({ kind: 'create' })}
          >
            <Plus className="h-4 w-4" />
            {t('actions.add')}
          </Button>
        }
        description={canManage ? undefined : t('read_only')}
        surface={view.kind === 'ready' ? 'plain' : 'card'}
      >
        <div aria-busy={list.isPending || list.isFetching}>{body}</div>
      </SettingsSection>

      {canManage && (
        <>
          <CreateCredentialDialog
            slots={slots}
            onClose={close}
            open={dialog.kind === 'create'}
          />
          <RenameCredentialDialog
            credential={dialogCredential('rename')}
            onClose={close}
          />
          <RotateCredentialDialog
            credential={dialogCredential('rotate')}
            onClose={close}
          />
          <DisableCredentialDialog
            credential={dialogCredential('disable')}
            onClose={close}
            onConfirm={(credential) => rowAction.run(credential, 'disable')}
          />
        </>
      )}
      <CredentialAuditSheet
        credential={dialogCredential('audit')}
        onClose={close}
      />
    </>
  );
}
