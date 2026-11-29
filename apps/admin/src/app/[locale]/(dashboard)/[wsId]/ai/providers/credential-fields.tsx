'use client';

import {
  type AiProviderCredentialProvider,
  VERTEX_CREDENTIAL_LOCATIONS,
  type VertexCredentialLocation,
} from '@tuturuuu/internal-api/infrastructure';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { CredentialDraft, CredentialDraftError } from './credential-draft';

const FIELD_FOR_ERROR: Record<CredentialDraftError, keyof CredentialDraft> = {
  api_key_required: 'apiKey',
  project_id_required: 'projectId',
  service_account_invalid: 'serviceAccountJson',
  service_account_required: 'serviceAccountJson',
};

/** Secret inputs never autofill or persist; the worker validates contents. */
export function CredentialFields({
  disabled,
  draft,
  error,
  onChange,
  provider,
}: {
  disabled: boolean;
  draft: CredentialDraft;
  error: CredentialDraftError | null;
  onChange: (draft: CredentialDraft) => void;
  provider: AiProviderCredentialProvider;
}) {
  const t = useTranslations('ai-providers-admin.fields');
  const tError = useTranslations('ai-providers-admin.validation');
  const id = useId();
  const invalidField = error ? FIELD_FOR_ERROR[error] : null;
  const errorId = `${id}-error`;
  const errorText = error ? (
    <p className="text-destructive text-sm" id={errorId} role="alert">
      {tError(error)}
    </p>
  ) : null;

  const fieldProps = (field: keyof CredentialDraft) => ({
    'aria-describedby': invalidField === field ? errorId : undefined,
    'aria-invalid': invalidField === field || undefined,
    disabled,
    id: `${id}-${field}`,
  });

  if (provider !== 'google_vertex') {
    return (
      <div className="space-y-2">
        <Label htmlFor={`${id}-apiKey`}>{t('api_key')}</Label>
        <Input
          {...fieldProps('apiKey')}
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          onChange={(event) =>
            onChange({ ...draft, apiKey: event.target.value })
          }
          spellCheck={false}
          type="password"
          value={draft.apiKey}
        />
        {errorText}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-projectId`}>{t('project_id')}</Label>
          <Input
            {...fieldProps('projectId')}
            autoComplete="off"
            onChange={(event) =>
              onChange({ ...draft, projectId: event.target.value })
            }
            spellCheck={false}
            value={draft.projectId}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-location`}>{t('location')}</Label>
          <Select
            disabled={disabled}
            onValueChange={(location) =>
              onChange({
                ...draft,
                location: location as VertexCredentialLocation,
              })
            }
            value={draft.location}
          >
            <SelectTrigger className="w-full" id={`${id}-location`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {VERTEX_CREDENTIAL_LOCATIONS.map((location) => (
                <SelectItem key={location} value={location}>
                  {location}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-serviceAccountJson`}>
          {t('service_account')}
        </Label>
        <Textarea
          {...fieldProps('serviceAccountJson')}
          autoComplete="off"
          className="max-h-60 min-h-32"
          data-1p-ignore
          data-lpignore="true"
          onChange={(event) =>
            onChange({ ...draft, serviceAccountJson: event.target.value })
          }
          spellCheck={false}
          value={draft.serviceAccountJson}
          variant="code"
        />
      </div>
      {errorText}
    </div>
  );
}
