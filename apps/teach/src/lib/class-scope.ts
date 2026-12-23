import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import { getWorkspaceUserLinkForUser } from '@tuturuuu/utils/workspace-user-link';
import { NextResponse } from 'next/server';
import type { SessionAuthContext } from './api-auth';

type ScopeAccess = { normalizedWsId: string; sbAdmin: TypedSupabaseClient };

/**
 * What a request changes. A quiz, quiz set or flashcard counts for every class
 * that uses it in a lesson or test. Items no class uses need no class.
 */
export type ClassContent = {
  classIds?: string[];
  flashcardIds?: string[];
  lessonIds?: string[];
  quizIds?: string[];
  setIds?: string[];
};

// A longer answer may be cut off by the API, so it can't prove access.
const MAX_ROWS = 1000;

// The Teach pages explain these codes in the reader's language.
function refuse(message: string, code?: string) {
  return NextResponse.json({ code, message }, { status: 403 });
}

function rows<T>({ data, error }: { data: T[] | null; error: unknown }) {
  if (error) throw error;
  if ((data?.length ?? 0) >= MAX_ROWS) throw new Error('Too many linked rows');
  return data ?? [];
}

/** Items of another workspace are left to the route, which answers 404. */
async function inWorkspace(
  { normalizedWsId, sbAdmin }: ScopeAccess,
  table: 'workspace_flashcards' | 'workspace_quiz_sets' | 'workspace_quizzes',
  ids: string[] = []
) {
  if (ids.length === 0) return [];
  const found = await sbAdmin
    .from(table)
    .select('id')
    .eq('ws_id', normalizedWsId)
    .in('id', ids);
  return rows(found).map(({ id }) => id);
}

async function getClassIds(access: ScopeAccess, content: ClassContent) {
  const db = access.sbAdmin;
  const [flashcardIds, quizIds, setIds] = await Promise.all([
    inWorkspace(access, 'workspace_flashcards', content.flashcardIds),
    inWorkspace(access, 'workspace_quizzes', content.quizIds),
    inWorkspace(access, 'workspace_quiz_sets', content.setIds),
  ]);
  const lessons = new Set(content.lessonIds);
  const sets = new Set(setIds);

  if (quizIds.length > 0) {
    const [inLessons, inTests, inSets] = await Promise.all([
      db
        .from('course_module_quizzes')
        .select('module_id')
        .in('quiz_id', quizIds),
      db.from('course_test_quizzes').select('module_id').in('quiz_id', quizIds),
      db.from('quiz_set_quizzes').select('set_id').in('quiz_id', quizIds),
    ]);
    for (const { module_id } of rows(inLessons)) lessons.add(module_id);
    for (const { module_id } of rows(inTests)) lessons.add(module_id);
    for (const { set_id } of rows(inSets)) sets.add(set_id);
  }
  if (sets.size > 0) {
    const inLessons = await db
      .from('course_module_quiz_sets')
      .select('module_id')
      .in('set_id', [...sets]);
    for (const { module_id } of rows(inLessons)) lessons.add(module_id);
  }
  if (flashcardIds.length > 0) {
    const inLessons = await db
      .from('course_module_flashcards')
      .select('module_id')
      .in('flashcard_id', flashcardIds);
    for (const { module_id } of rows(inLessons)) lessons.add(module_id);
  }

  const classes = new Set(content.classIds);
  if (lessons.size > 0) {
    const found = rows(
      await db
        .from('workspace_course_modules')
        .select('id, group_id')
        .in('id', [...lessons])
    );
    if (found.length !== lessons.size) throw new Error('Lesson not found');
    for (const { group_id } of found) classes.add(group_id);
  }
  return [...classes];
}

async function manages(
  access: ScopeAccess,
  userId: string,
  content: ClassContent
) {
  const { normalizedWsId, sbAdmin } = access;
  const classIds = await getClassIds(access, content);
  if (classIds.length === 0) return true;

  const link = await getWorkspaceUserLinkForUser(normalizedWsId, userId, {
    authorizationClient: sbAdmin,
    autoRepair: false,
  });
  if (link?.workspace_users?.ws_id !== normalizedWsId) return false;

  const managed = new Set(
    rows(
      await sbAdmin
        .from('workspace_user_groups_users')
        .select('group_id')
        .eq('user_id', link.virtual_user_id)
        .eq('role', 'TEACHER')
        .in('group_id', classIds)
    ).map(({ group_id }) => group_id)
  );
  return classIds.every((classId) => managed.has(classId));
}

/**
 * Class content follows the same scope as class members: `update_user_groups`
 * covers the classes the member manages, and every class together with
 * `view_user_groups`. `manage_users` and `manage_courses` cover every class.
 * Returns the refusal, or null when the member may continue.
 */
export async function requireClassScope(
  context: SessionAuthContext,
  access: ScopeAccess,
  content: ClassContent
) {
  try {
    const permissions = await getPermissions({
      user: context.user,
      wsId: access.normalizedWsId,
    });
    if (
      permissions?.containsPermission('manage_users') ||
      permissions?.containsPermission('manage_courses')
    ) {
      return null;
    }
    if (!permissions?.containsPermission('update_user_groups')) {
      return refuse('Insufficient permissions');
    }
    if (permissions.containsPermission('view_user_groups')) return null;

    const { classIds, lessonIds, ...items } = content;
    if (!(await manages(access, context.user.id, { classIds, lessonIds }))) {
      return refuse('You do not manage this class', 'CLASS_NOT_MANAGED');
    }
    if (!(await manages(access, context.user.id, items))) {
      return refuse(
        'This content is used in a class you do not manage',
        'USED_IN_OTHER_CLASS'
      );
    }
    return null;
  } catch (error) {
    console.error('Failed to check class access', { error });
    return NextResponse.json(
      { message: 'Failed to check class access' },
      { status: 500 }
    );
  }
}
