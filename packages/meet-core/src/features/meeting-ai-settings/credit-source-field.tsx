'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { SettingsField } from '../../../../ui/src/components/ui/custom/settings-field';
import type {
  MeetAiCreditSource,
  MeetAiSettings,
} from './ai-settings-contract';

const WORKSPACE_PREFIX = 'workspace:';

function encode(source: MeetAiCreditSource) {
  return source.kind === 'workspace'
    ? `${WORKSPACE_PREFIX}${source.workspaceId}`
    : source.kind;
}

function decode(value: string): MeetAiCreditSource | null {
  if (
    value === 'host_workspace' ||
    value === 'personal' ||
    value === 'workspace_key'
  )
    return { kind: value };
  return value.startsWith(WORKSPACE_PREFIX)
    ? { kind: 'workspace', workspaceId: value.slice(WORKSPACE_PREFIX.length) }
    : null;
}

/**
 * Who pays for Mira in this meeting; the hosting workspace by default. The
 * hosting workspace's own AI key is offered when the workspace has one with
 * Meet access and workspace keys are enabled. Mira chat, analysis and
 * Live requests stop if that key is unavailable.
 */
export function CreditSourceField({
  settings,
  disabled,
  triggerRef,
  onChange,
}: {
  settings: MeetAiSettings;
  disabled: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  onChange: (source: MeetAiCreditSource) => void;
}) {
  const t = useTranslations('meet.ai_settings');
  // A revoked payer is no source at all: the picker asks for a choice, so
  // picking the hosting workspace saves instead of matching a stale default.
  const revoked = settings.refusal?.code === 'credit_source_revoked';
  const workspaceKey = settings.workspaceKeyAvailable === true;
  const unavailableKey =
    !workspaceKey && settings.creditSource.kind === 'workspace_key';
  return (
    <SettingsField label={t('credit_source')} layout="compact">
      {(field) => (
        <Select
          value={revoked || unavailableKey ? '' : encode(settings.creditSource)}
          disabled={disabled}
          onValueChange={(value) => {
            const source = decode(value);
            if (source) onChange(source);
          }}
        >
          <SelectTrigger {...field} ref={triggerRef} className="w-full sm:w-64">
            <SelectValue placeholder={t('credit_source_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="host_workspace">
              {t('credit_host_workspace')}
            </SelectItem>
            {workspaceKey && (
              <SelectItem
                value="workspace_key"
                data-testid="meet-ai-credit-workspace-key"
              >
                {t('credit_workspace_key')}
              </SelectItem>
            )}
            <SelectItem value="personal">{t('credit_personal')}</SelectItem>
            {settings.creditWorkspaces.map((workspace) => (
              <SelectItem
                key={workspace.id}
                value={`${WORKSPACE_PREFIX}${workspace.id}`}
              >
                {workspace.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </SettingsField>
  );
}
