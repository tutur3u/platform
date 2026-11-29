import type {
  AiProviderCredentialInput,
  AiProviderCredentialProvider,
  VertexCredentialLocation,
} from '@tuturuuu/internal-api/infrastructure';

/**
 * Unsaved credential input. It lives only in the open dialog's state; secret
 * fields are cleared after every submission and whenever the dialog closes.
 */
export interface CredentialDraft {
  apiKey: string;
  location: VertexCredentialLocation;
  projectId: string;
  serviceAccountJson: string;
}

export type CredentialDraftError =
  | 'api_key_required'
  | 'project_id_required'
  | 'service_account_invalid'
  | 'service_account_required';

export type CredentialDraftResult =
  | { credential: AiProviderCredentialInput; ok: true }
  | { error: CredentialDraftError; ok: false };

export const EMPTY_CREDENTIAL_DRAFT: CredentialDraft = {
  apiKey: '',
  location: 'global',
  projectId: '',
  serviceAccountJson: '',
};

export function clearCredentialSecrets(draft: CredentialDraft) {
  return { ...draft, apiKey: '', serviceAccountJson: '' };
}

function parseServiceAccount(
  value: string
): Record<string, unknown> | CredentialDraftError {
  if (!value.trim()) return 'service_account_required';
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Parse failures and non-object JSON share one message.
  }
  return 'service_account_invalid';
}

/** Shapes the draft for the worker, which owns full credential validation. */
export function buildCredentialInput(
  provider: AiProviderCredentialProvider,
  draft: CredentialDraft
): CredentialDraftResult {
  if (provider !== 'google_vertex') {
    const apiKey = draft.apiKey.trim();
    return apiKey
      ? { credential: { apiKey }, ok: true }
      : { error: 'api_key_required', ok: false };
  }

  const projectId = draft.projectId.trim();
  if (!projectId) return { error: 'project_id_required', ok: false };
  const serviceAccount = parseServiceAccount(draft.serviceAccountJson);
  if (typeof serviceAccount === 'string') {
    return { error: serviceAccount, ok: false };
  }
  return {
    credential: { location: draft.location, projectId, serviceAccount },
    ok: true,
  };
}

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
