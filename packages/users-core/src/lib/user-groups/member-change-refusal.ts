interface MemberChangeError {
  code?: string;
  message?: string;
  details?: string | null;
}

const REFUSALS: Record<string, { code: string; message: string }> = {
  'course membership requires manage_courses': {
    code: 'COURSE_MANAGEMENT_REQUIRED',
    message:
      'Course management permission is required to change the members of published or course groups',
  },
  user_group_member_workspace_mismatch: {
    code: 'GROUP_MEMBER_WORKSPACE_MISMATCH',
    message: 'At least one contact is not in this workspace',
  },
  user_group_not_found: {
    code: 'GROUP_UNAVAILABLE',
    message: 'Workspace user group not found or inaccessible',
  },
  user_group_manager_protected_principal: {
    code: 'GROUP_MANAGER_PROTECTED',
    message:
      'Your own manager role and the roles of protected accounts cannot be changed here',
  },
  user_group_manager_scope_required: {
    code: 'GROUP_MANAGER_SCOPE_REQUIRED',
    message: 'You can only change managers of groups you can open',
  },
  user_group_manager_scope_exceeds_actor: {
    code: 'GROUP_MANAGER_SCOPE_EXCEEDS_ACTOR',
    message: 'This contact has permissions that you do not have',
  },
};

/**
 * Why the database refused to change group members, or null when it failed for
 * another reason. The database decides who may change a member or a manager.
 */
export function memberChangeRefusal(error: MemberChangeError) {
  if (error.code !== '42501') return null;
  if (error.details === 'manager_credit_requires_payroll') {
    return {
      code: 'GROUP_MANAGER_CREDIT_REQUIRES_PAYROLL',
      message:
        'Payroll permission is required to add a contact who does not manage a group yet',
    };
  }
  return (
    REFUSALS[error.message ?? ''] ?? {
      code: 'GROUP_MEMBER_CHANGE_REFUSED',
      message: 'This change to the group members was refused',
    }
  );
}
