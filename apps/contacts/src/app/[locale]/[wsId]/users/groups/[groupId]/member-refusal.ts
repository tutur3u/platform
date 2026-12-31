import { InternalApiError } from '@tuturuuu/internal-api';

const REFUSAL_KEYS = {
  COURSE_MANAGEMENT_REQUIRED: 'ws-user-group-details.refused_course_group',
  GROUP_MANAGER_CREDIT_REQUIRES_PAYROLL:
    'ws-user-group-details.refused_first_manager_role',
  GROUP_MANAGER_PROTECTED: 'ws-user-group-details.refused_protected_manager',
  GROUP_MANAGER_SCOPE_EXCEEDS_ACTOR:
    'ws-user-group-details.refused_more_permissions',
  GROUP_MANAGER_SCOPE_REQUIRED: 'ws-user-group-details.refused_group_access',
  GROUP_MEMBER_CHANGE_REFUSED: 'ws-user-group-details.refused_other',
  GROUP_MEMBER_WORKSPACE_MISMATCH:
    'ws-user-group-details.refused_other_workspace',
  GROUP_UNAVAILABLE: 'ws-user-group-details.refused_group_unavailable',
  GROUP_UPDATE_PERMISSION_REQUIRED: 'ws-user-group-details.refused_no_update',
} as const;

/** The text for a refused member change, or null for any other error. */
export function memberRefusalKey(error: unknown) {
  if (!(error instanceof InternalApiError) || !error.code) return null;
  return Object.hasOwn(REFUSAL_KEYS, error.code)
    ? REFUSAL_KEYS[error.code as keyof typeof REFUSAL_KEYS]
    : null;
}
