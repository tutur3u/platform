'use client';

import {
  type DeployAction,
  type DeployEnvironmentName,
  type DeployRecord,
  isDeployUrl,
  isProviderDeploymentId,
} from '@tuturuuu/internal-api/infrastructure';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { type RecordAction, shortSha } from './deployment-view';

export type PendingAction =
  | {
      environment: DeployEnvironmentName;
      action: RecordAction;
      record: DeployRecord;
    }
  | { environment: DeployEnvironmentName; action: 'release-hold'; lane: string }
  | { environment: DeployEnvironmentName; action: 'stop' | 'resume' };

const DESTRUCTIVE = new Set<PendingAction['action']>([
  'rollback',
  'cancel',
  'stop',
]);

export function DeploymentActionDialog({
  pending,
  submitting,
  onClose,
  onSubmit,
}: {
  pending: PendingAction | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (environment: DeployEnvironmentName, action: DeployAction) => void;
}) {
  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => !open && !submitting && onClose()}
    >
      <AlertDialogContent>
        {pending && (
          // Keyed so each opened action starts from empty inputs.
          <ActionForm
            key={`${pending.environment}:${pending.action}:${'record' in pending ? pending.record.id : ''}`}
            pending={pending}
            submitting={submitting}
            onSubmit={onSubmit}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ActionForm({
  pending,
  submitting,
  onSubmit,
}: {
  pending: PendingAction;
  submitting: boolean;
  onSubmit: (environment: DeployEnvironmentName, action: DeployAction) => void;
}) {
  const t = useTranslations('deployments');
  const fieldId = useId();
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<'succeeded' | 'failed'>('succeeded');
  const [url, setUrl] = useState('');
  const [providerId, setProviderId] = useState('');
  // The coordinator reads back the live Worker deployment before it accepts a
  // production resolve for a satellite app.
  const asksProviderId =
    pending.action === 'resolve' && pending.environment === 'production';
  // An unknown deployment is recovered only from its provider readback.
  const needsProviderId =
    asksProviderId &&
    'record' in pending &&
    pending.record.status === 'unknown';
  const subject =
    'record' in pending
      ? shortSha(pending.record.sha)
      : pending.action === 'release-hold'
        ? pending.lane
        : t(`environments.${pending.environment}`);

  const build = (): DeployAction | null => {
    switch (pending.action) {
      case 'promote':
      case 'rollback':
      case 'cancel':
        return { action: pending.action, deploymentId: pending.record.id };
      case 'resolve':
        if (needsProviderId && !providerId.trim()) return null;
        return {
          action: 'resolve',
          deploymentId: pending.record.id,
          outcome,
          url: url.trim() || null,
          ...(asksProviderId && providerId.trim()
            ? { providerDeploymentId: providerId.trim() }
            : {}),
        };
      case 'release-hold':
        return { action: 'release-hold', lane: pending.lane };
      case 'stop':
        return reason.trim() ? { action: 'stop', reason: reason.trim() } : null;
      case 'resume':
        return { action: 'resume' };
    }
  };
  const action = build();
  const urlInvalid = url.trim() !== '' && !isDeployUrl(url.trim());
  const providerIdInvalid =
    providerId.trim() !== '' && !isProviderDeploymentId(providerId.trim());
  const invalid = urlInvalid || (asksProviderId && providerIdInvalid);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (action && !invalid) onSubmit(pending.environment, action);
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {t(`confirm.${pending.action}.title`, { subject })}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {t(`confirm.${pending.action}.description`)}
        </AlertDialogDescription>
      </AlertDialogHeader>

      {pending.action === 'stop' && (
        <div className="grid gap-2">
          <Label htmlFor={`${fieldId}-reason`}>{t('stop_reason')}</Label>
          <Input
            id={`${fieldId}-reason`}
            required
            maxLength={200}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      )}

      {pending.action === 'resolve' && (
        <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor={`${fieldId}-outcome`}>{t('resolve_outcome')}</Label>
            <Select
              value={outcome}
              onValueChange={(value) =>
                setOutcome(value as 'succeeded' | 'failed')
              }
            >
              <SelectTrigger id={`${fieldId}-outcome`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="succeeded">
                  {t('statuses.succeeded')}
                </SelectItem>
                <SelectItem value="failed">{t('statuses.failed')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${fieldId}-url`}>{t('resolve_url')}</Label>
            <Input
              id={`${fieldId}-url`}
              type="url"
              inputMode="url"
              placeholder="https://"
              aria-invalid={urlInvalid}
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          {asksProviderId && (
            <div className="grid gap-2">
              <Label htmlFor={`${fieldId}-provider`}>
                {t('resolve_provider_deployment')}
              </Label>
              <Input
                id={`${fieldId}-provider`}
                required={needsProviderId}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('resolve_provider_deployment_placeholder')}
                aria-invalid={providerIdInvalid}
                value={providerId}
                onChange={(event) => setProviderId(event.target.value)}
              />
            </div>
          )}
        </div>
      )}

      <AlertDialogFooter>
        <AlertDialogCancel disabled={submitting}>
          {t('cancel')}
        </AlertDialogCancel>
        <Button
          type="submit"
          variant={DESTRUCTIVE.has(pending.action) ? 'destructive' : 'default'}
          disabled={!action || invalid || submitting}
        >
          {t(`actions.${pending.action}`)}
        </Button>
      </AlertDialogFooter>
    </form>
  );
}
