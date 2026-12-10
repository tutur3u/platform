'use client';

import { WORKSPACE_AI_PROVIDERS } from '@tuturuuu/internal-api/ai-provider-keys';
import {
  SettingsSection,
  SettingsSectionBlock,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  NativePanelError,
  NativePanelLoading,
} from '../settings-dialog-native-panel-utils';
import { KeySettingsDialog } from './key-settings-dialog';
import { PROVIDER_NAMES } from './labels';
import { type ProviderKeyDialog, ProviderKeyRow } from './provider-key-row';
import { SaveKeyDialog } from './save-key-dialog';
import { useAiProviderKeys } from './use-ai-provider-keys';

const EVENT_KEYS = {
  created: 'events.created',
  marked_invalid: 'events.marked_invalid',
  operator_revoked: 'events.operator_revoked',
  replaced: 'events.replaced',
  restored: 'events.restored',
  revoked: 'events.revoked',
  settings_changed: 'events.settings_changed',
  tested: 'events.tested',
  validated: 'events.validated',
  validation_failed: 'events.validation_failed',
} as const;

function eventKey(action: string) {
  return Object.hasOwn(EVENT_KEYS, action)
    ? EVENT_KEYS[action as keyof typeof EVENT_KEYS]
    : undefined;
}

export function AiProviderKeysPanel({ wsId }: { wsId: string }) {
  const t = useTranslations('ai-provider-keys');
  const format = useFormatter();
  const query = useAiProviderKeys(wsId);
  const [dialog, setDialog] = useState<ProviderKeyDialog | null>(null);

  if (query.isPending) return <NativePanelLoading />;
  if (query.isError)
    return <NativePanelError onRetry={() => query.refetch()} />;

  const { available, events, keys, removalAvailable } = query.data;
  const close = () => setDialog(null);

  return (
    <>
      <SettingsSection description={t('fee_line')}>
        {!available && (
          <SettingsSectionMessage tone="muted">
            {t('unavailable')}
          </SettingsSectionMessage>
        )}
        {WORKSPACE_AI_PROVIDERS.map((provider) => (
          <ProviderKeyRow
            available={available}
            current={keys.find((key) => key.provider === provider)}
            key={provider}
            onOpen={setDialog}
            provider={provider}
            removalAvailable={removalAvailable}
            wsId={wsId}
          />
        ))}
      </SettingsSection>
      {events.length > 0 && (
        <SettingsSection title={t('activity')}>
          <SettingsSectionBlock>
            <ul className="space-y-2 text-sm">
              {events.slice(0, 10).map((event) => {
                const key = eventKey(event.action);
                return (
                  <li
                    className="flex flex-wrap justify-between gap-2"
                    key={event.id}
                  >
                    <span>
                      {key
                        ? t(key, {
                            provider: PROVIDER_NAMES[event.provider],
                          })
                        : PROVIDER_NAMES[event.provider]}
                    </span>
                    <time className="text-muted-foreground" dateTime={event.at}>
                      {format.relativeTime(new Date(event.at))}
                    </time>
                  </li>
                );
              })}
            </ul>
          </SettingsSectionBlock>
        </SettingsSection>
      )}
      {dialog?.kind === 'save' && (
        <SaveKeyDialog
          onClose={close}
          provider={dialog.provider}
          replacing={dialog.replacing}
          wsId={wsId}
        />
      )}
      {dialog?.kind === 'settings' && (
        <KeySettingsDialog current={dialog.key} onClose={close} wsId={wsId} />
      )}
    </>
  );
}
