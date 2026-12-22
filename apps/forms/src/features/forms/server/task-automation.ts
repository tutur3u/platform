import type { TypedSupabaseClient } from '@tuturuuu/supabase/next/client';
import type { FormStudioInput } from '../schema';
import {
  FormTaskAutomationForbiddenError,
  FormTaskListUnavailableError,
} from './errors';
import { assertWorkspaceTaskListOwned } from './submission-actions';

type TaskAutomation = FormStudioInput['settings']['autoCreateTask'];

function isSameAutomation(left: TaskAutomation, right: TaskAutomation) {
  return (
    left.enabled === right.enabled &&
    left.listId === right.listId &&
    left.titlePrefix === right.titlePrefix
  );
}

/**
 * Guards the task automation part of a form save.
 *
 * Routing cards into a board is a Tasks capability, so changing it needs
 * `manage_projects` on top of `manage_forms`. An editor without it can still
 * save everything else as long as the stored automation is left alone; the
 * submission path re-checks the list before every card it creates.
 *
 * The list is only looked up while automation is on, so a list that was deleted
 * or archived never blocks a form that does not use it.
 */
export async function assertTaskAutomationSave({
  supabase,
  wsId,
  canManageProjects,
  current,
  next,
}: {
  supabase: TypedSupabaseClient;
  wsId: string;
  canManageProjects: boolean;
  current: TaskAutomation;
  next: TaskAutomation;
}) {
  if (!canManageProjects) {
    if (!isSameAutomation(current, next)) {
      throw new FormTaskAutomationForbiddenError();
    }
    return;
  }

  if (!next.enabled || !next.listId) return;

  if (!(await assertWorkspaceTaskListOwned(supabase, wsId, next.listId))) {
    throw new FormTaskListUnavailableError();
  }
}
