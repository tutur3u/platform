'use client';

import {
  WORKSPACE_AI_KEY_GROUPS,
  type WorkspaceAiKeyGroup,
  type WorkspaceAiProviderKey,
} from '@tuturuuu/internal-api/ai-provider-keys';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { PROVIDER_NAMES } from './labels';
import {
  useAiProviderKeyErrorMessage,
  useAiProviderKeyMutations,
} from './use-ai-provider-keys';

function SwitchRow({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <Label className="font-normal" htmlFor={id}>
        {label}
      </Label>
      <Switch checked={checked} id={id} onCheckedChange={onChange} />
    </div>
  );
}

/** Which features use the key, and whether platform keys may step in. */
export function KeySettingsDialog({
  wsId,
  current,
  onClose,
}: {
  wsId: string;
  current: WorkspaceAiProviderKey;
  onClose: () => void;
}) {
  const t = useTranslations('ai-provider-keys');
  const [groups, setGroups] = useState<WorkspaceAiKeyGroup[]>(
    current.enabledGroups
  );
  const [fallback, setFallback] = useState(current.allowPlatformFallback);
  const { settings } = useAiProviderKeyMutations(wsId);
  const errorMessage = useAiProviderKeyErrorMessage();

  const toggle = (group: WorkspaceAiKeyGroup, on: boolean) =>
    setGroups((previous) =>
      on
        ? [...new Set([...previous, group])]
        : previous.filter((value) => value !== group)
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('settings_title', {
              provider: PROVIDER_NAMES[current.provider],
            })}
          </DialogTitle>
        </DialogHeader>
        <fieldset className="divide-y">
          <legend className="mb-1 font-medium text-sm">{t('used_for')}</legend>
          {WORKSPACE_AI_KEY_GROUPS.map((group) => (
            <SwitchRow
              checked={groups.includes(group)}
              key={group}
              label={t(`groups.${group}`)}
              onChange={(on) => toggle(group, on)}
            />
          ))}
        </fieldset>
        <SwitchRow
          checked={fallback}
          label={t('platform_fallback')}
          onChange={setFallback}
        />
        {settings.error && (
          <p className="text-destructive text-sm" role="alert">
            {errorMessage(settings.error)}
          </p>
        )}
        <DialogFooter>
          <Button onClick={onClose} type="button" variant="outline">
            {t('cancel')}
          </Button>
          <Button
            disabled={settings.isPending}
            onClick={() =>
              settings.mutate(
                {
                  allowPlatformFallback: fallback,
                  enabledGroups: groups,
                  provider: current.provider,
                },
                { onSuccess: onClose }
              )
            }
            type="button"
          >
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
