'use client';

import {
  isPartnerGrantee,
  RESOURCE_GRANT_MAX_DAYS,
  type CreateResourceGrantInput,
  type ResourceGrantRole,
  type ResourceGrantType,
  type ResourceGrantWorkspace,
  resourceGrantExpiryIssue,
} from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { Button } from '../../button';
import { Label } from '../../label';
import { ShareExpiryField } from './share-expiry-field';
import { expiryIsoFromDay, isWorkspaceId } from './share-grant-helpers';
import { ShareGrantConfirm } from './share-grant-confirm';
import {
  expiryIssueMessage,
  shareTargetErrorMessage,
} from './share-grant-labels';
import { ShareRoleSelect } from './share-role-select';
import { ShareWorkspacePicker } from './share-workspace-picker';
import {
  type ResourceGrantMutations,
  useResolveShareTarget,
} from './use-resource-grants';

interface ShareGrantFormProps {
  wsId: string;
  resourceType: ResourceGrantType;
  targets: ResourceGrantWorkspace[];
  /** Workspaces that already hold a grant; they are changed from the list. */
  grantedWorkspaceIds: ReadonlySet<string>;
  create: ResourceGrantMutations['create'];
  onShared?: () => void;
}

type FieldErrors = { workspace?: string; expiry?: string };
type ShareInput = Omit<CreateResourceGrantInput, 'resourceType' | 'resourceId'>;

export function ShareGrantForm({
  wsId,
  resourceType,
  targets,
  grantedWorkspaceIds,
  create,
  onShared,
}: ShareGrantFormProps) {
  const t = useTranslations('share-with-workspace');
  const ids = {
    workspaceError: useId(),
    role: useId(),
    expiry: useId(),
    expiryHint: useId(),
  };
  const [granteeWsId, setGranteeWsId] = useState<string | null>(null);
  const [role, setRole] = useState<ResourceGrantRole>('viewer');
  const [expiryDay, setExpiryDay] = useState<Date | undefined>();
  const [errors, setErrors] = useState<FieldErrors>({});
  /** A pasted workspace awaiting confirmation by its display name. */
  const [confirming, setConfirming] = useState<{
    name: string;
    input: ShareInput;
  } | null>(null);
  const resolve = useResolveShareTarget(wsId, resourceType);
  const busy = create.isPending || resolve.isPending;

  const partner = granteeWsId === null || isPartnerGrantee(granteeWsId);
  const available = targets.filter(
    (workspace) =>
      workspace.id !== wsId && !grantedWorkspaceIds.has(workspace.id)
  );

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    if (!granteeWsId) next.workspace = t('workspace_required');
    else if (!isWorkspaceId(granteeWsId))
      next.workspace = t('workspace_invalid_id');
    else if (granteeWsId === wsId) next.workspace = t('error_self_grant');
    const issue = resourceGrantExpiryIssue(
      granteeWsId ?? '',
      expiryIsoFromDay(expiryDay)
    );
    if (issue) next.expiry = expiryIssueMessage(t, issue);
    return next;
  };

  const share = (input: ShareInput) =>
    create.mutate(input, {
      onSuccess: () => {
        setConfirming(null);
        setGranteeWsId(null);
        setExpiryDay(undefined);
        setRole('viewer');
        onShared?.();
      },
    });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = validate();
    setErrors(next);
    if (next.workspace || next.expiry || !granteeWsId) return;
    const input = { granteeWsId, role, expiresAt: expiryIsoFromDay(expiryDay) };
    if (targets.some((workspace) => workspace.id === granteeWsId))
      return share(input);
    // A pasted ID is confirmed by the name the lookup returns.
    resolve.mutate(granteeWsId, {
      onSuccess: ({ data }) =>
        setConfirming({
          name: data.name?.trim() || t('unknown_workspace'),
          input,
        }),
      onError: (error) =>
        setErrors({ workspace: shareTargetErrorMessage(t, error) }),
    });
  };

  return (
    <form noValidate onSubmit={submit} className="grid gap-4">
      <div className="grid gap-2">
        <Label>{t('workspace_label')}</Label>
        <ShareWorkspacePicker
          value={granteeWsId}
          onChange={(id) => {
            setGranteeWsId(id);
            setErrors((current) => ({
              workspace: undefined,
              expiry: isPartnerGrantee(id) ? current.expiry : undefined,
            }));
          }}
          targets={available}
          ariaLabel={t('workspace_label')}
          ariaDescribedBy={errors.workspace ? ids.workspaceError : undefined}
          invalid={Boolean(errors.workspace)}
          disabled={busy}
        />
        {errors.workspace ? (
          <p
            id={ids.workspaceError}
            role="alert"
            className="text-destructive text-sm"
          >
            {errors.workspace}
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-2">
          <Label htmlFor={ids.role}>{t('role_label')}</Label>
          <ShareRoleSelect
            id={ids.role}
            value={role}
            onChange={setRole}
            disabled={busy}
          />
        </div>
        <div className="grid content-start gap-2">
          <Label htmlFor={ids.expiry}>{t('expiry_label')}</Label>
          <ShareExpiryField
            id={ids.expiry}
            value={expiryDay}
            onChange={(day) => {
              setExpiryDay(day);
              setErrors((current) => ({ ...current, expiry: undefined }));
            }}
            allowClear={!partner}
            ariaDescribedBy={ids.expiryHint}
            invalid={Boolean(errors.expiry)}
            disabled={busy}
          />
          <p
            id={ids.expiryHint}
            role={errors.expiry ? 'alert' : undefined}
            className={
              errors.expiry
                ? 'text-destructive text-sm'
                : 'text-muted-foreground text-xs'
            }
          >
            {errors.expiry ??
              (partner
                ? t('expiry_hint_partner', { days: RESOURCE_GRANT_MAX_DAYS })
                : t('expiry_hint_internal'))}
          </p>
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={busy}>
          {t('submit')}
        </Button>
      </div>
      <ShareGrantConfirm
        workspaceName={confirming?.name ?? null}
        pending={create.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => confirming && share(confirming.input)}
      />
    </form>
  );
}
