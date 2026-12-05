import {
  RESOURCE_GRANT_MAX_DAYS,
  type ResourceGrantErrorCode,
  type ResourceGrantExpiryIssue,
  type ResourceGrantRole,
  type ResourceGrantStatus,
} from '@tuturuuu/internal-api/resource-grants';
import { errorStatus, resourceGrantErrorCode } from './share-grant-helpers';

/** Translator bound to the `share-with-workspace` namespace. */
export type ShareTranslator = (
  key: string,
  values?: Record<string, string | number>
) => string;

export function roleLabel(t: ShareTranslator, role: ResourceGrantRole) {
  switch (role) {
    case 'owner':
      return t('role_owner');
    case 'editor':
      return t('role_editor');
    case 'reviewer':
      return t('role_reviewer');
    case 'viewer':
      return t('role_viewer');
  }
}

export function roleDescription(t: ShareTranslator, role: ResourceGrantRole) {
  switch (role) {
    case 'owner':
      return t('role_owner_description');
    case 'editor':
      return t('role_editor_description');
    case 'reviewer':
      return t('role_reviewer_description');
    case 'viewer':
      return t('role_viewer_description');
  }
}

export function statusLabel(t: ShareTranslator, status: ResourceGrantStatus) {
  switch (status) {
    case 'active':
      return t('status_active');
    case 'expired':
      return t('status_expired');
    case 'revoked':
      return t('status_revoked');
  }
}

export function expiryIssueMessage(
  t: ShareTranslator,
  issue: ResourceGrantExpiryIssue
) {
  switch (issue) {
    case 'expiry_required':
      return t('expiry_required');
    case 'expiry_in_past':
      return t('expiry_in_past');
    case 'expiry_too_far':
      return t('expiry_too_far', { days: RESOURCE_GRANT_MAX_DAYS });
  }
}

function errorCodeMessage(t: ShareTranslator, code: ResourceGrantErrorCode) {
  switch (code) {
    case 'RESOURCE_GRANTS_UNAVAILABLE':
      return t('error_unavailable');
    case 'RESOURCE_GRANT_INVALID':
      return t('error_invalid');
    case 'RESOURCE_GRANT_EXPIRY_REQUIRED':
      return t('expiry_required');
    case 'RESOURCE_GRANT_EXPIRY_IN_PAST':
      return t('expiry_in_past');
    case 'RESOURCE_GRANT_EXPIRY_TOO_FAR':
      return t('expiry_too_far', { days: RESOURCE_GRANT_MAX_DAYS });
    case 'RESOURCE_GRANT_SELF_GRANT':
      return t('error_self_grant');
    case 'RESOURCE_GRANT_GRANTEE_UNAVAILABLE':
      return t('error_grantee_unavailable');
    case 'RESOURCE_GRANT_CONFLICT':
      return t('error_conflict');
    case 'RESOURCE_GRANT_NOT_FOUND':
      return t('error_not_found');
    case 'RESOURCE_GRANT_REVOKED':
      return t('error_revoked');
    case 'RESOURCE_GRANT_FORBIDDEN':
      return t('error_forbidden');
  }
}

/** Localized message for a failed grants request. */
export function resourceGrantErrorMessage(t: ShareTranslator, error: unknown) {
  const code = resourceGrantErrorCode(error);
  return code ? errorCodeMessage(t, code) : t('error_generic');
}

/**
 * Message for a failed pasted-ID lookup. Every refusal reads the same, so the
 * dialog never reveals whether a workspace with that ID exists.
 */
export function shareTargetErrorMessage(t: ShareTranslator, error: unknown) {
  const code = resourceGrantErrorCode(error);
  if (
    code === 'RESOURCE_GRANT_GRANTEE_UNAVAILABLE' ||
    errorStatus(error) === 404
  )
    return t('error_grantee_unavailable');
  return resourceGrantErrorMessage(t, error);
}
