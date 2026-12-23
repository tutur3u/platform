import {
  hasCompletedTuitionCoverage,
  type TuitionCoverage,
} from '@tuturuuu/finance-core/tuition-coverage';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { classDay, workspaceDay } from '@tuturuuu/utils/class-day';

export type ClassTuitionScope =
  | { kind: 'administrator' }
  | { kind: 'student' | 'teacher'; contactId: string };

type Enrollment = { user_id: string; created_at: string | null };
type Roster = {
  starting_date: string | null;
  ending_date: string | null;
  workspace: { timezone: string | null } | null;
  roster: Enrollment[];
};

type BlockedGroup = {
  id: string;
  is_guest: boolean | null;
  is_course_published: boolean;
  lessons: { id: string }[];
  tests: { id: string }[];
};

type Payment = TuitionCoverage & { customer_id: string };
const groupLink = 'workspace_user_roles_users_role_id_fkey';
const workspaceLink = 'workspace_user_roles_ws_id_fkey';
const contactLink = 'workspace_user_roles_users_user_id_fkey';
const ledgerLimit = 1_000;
const hideBlockedMembersConfigId =
  'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';

async function readRoster({
  db,
  wsId,
  classId,
  scope,
  after,
  limit,
}: {
  db: TypedSupabaseClient;
  wsId: string;
  classId: string;
  scope: ClassTuitionScope;
  after?: string;
  limit: number;
}) {
  const teacherJoin =
    scope.kind === 'teacher'
      ? `, teacher:workspace_user_groups_users!${groupLink}!inner(user_id, contact:workspace_users!${contactLink}!inner(id))`
      : '';
  const query = db
    .from('workspace_user_groups')
    .select(
      `starting_date, ending_date, workspace:workspaces!${workspaceLink}(timezone), roster:workspace_user_groups_users!${groupLink}(user_id, created_at, contact:workspace_users!${contactLink}!inner(id))${teacherJoin}`
    )
    .eq('id', classId)
    .eq('ws_id', wsId)
    .eq('archived', false)
    .eq('is_guest', false)
    .eq('roster.role', 'STUDENT')
    .eq('roster.contact.ws_id', wsId)
    .eq('roster.contact.archived', false)
    .order('user_id', { referencedTable: 'roster' })
    .limit(limit, { referencedTable: 'roster' });

  if (scope.kind === 'student') {
    query.eq('is_course_published', true).eq('roster.user_id', scope.contactId);
  }
  if (scope.kind === 'teacher') {
    query
      .eq('teacher.user_id', scope.contactId)
      .eq('teacher.role', 'TEACHER')
      .eq('teacher.contact.ws_id', wsId)
      .eq('teacher.contact.archived', false);
  }
  if (after) query.gt('roster.user_id', after);

  const { data, error } = await query
    .maybeSingle()
    .overrideTypes<Roster, { merge: false }>();
  if (error) throw error;
  if (scope.kind === 'student' && !data?.roster.length) return null;
  return data;
}

/**
 * Blocked groups whose members the pending RPCs hide in every class. Mirrors
 * private.pending_invoice_member_hidden_group_ids: off unless the workspace
 * switches it on, and never a guest course that is published or has content.
 */
async function listMemberHiddenGroupIds(
  db: TypedSupabaseClient,
  wsId: string,
  blockedGroups: string[]
) {
  const { data: config, error: configError } = await db
    .from('workspace_configs')
    .select('value')
    .eq('ws_id', wsId)
    .eq('id', hideBlockedMembersConfigId)
    .maybeSingle();
  if (configError) throw configError;
  if (config?.value.trim().toLowerCase() !== 'true') return [];

  const { data, error } = await db
    .from('workspace_user_groups')
    .select(
      'id, is_guest, is_course_published, lessons:workspace_course_modules!workspace_course_modules_group_id_fkey(id), tests:course_tests!course_tests_course_id_fkey(id)'
    )
    .eq('ws_id', wsId)
    .in('id', blockedGroups)
    .limit(1, { referencedTable: 'lessons' })
    .limit(1, { referencedTable: 'tests' })
    .limit(ledgerLimit)
    .overrideTypes<BlockedGroup[], { merge: false }>();
  if (error) throw error;
  if (!data || data.length >= ledgerLimit) {
    throw new Error('Class tuition read returned incomplete Finance evidence');
  }
  return data
    .filter(
      (group) =>
        !(
          group.is_guest === true &&
          (group.is_course_published ||
            group.lessons.length > 0 ||
            group.tests.length > 0)
        )
    )
    .map(({ id }) => id);
}

export async function listClassTuition({
  month,
  ...input
}: Parameters<typeof readRoster>[0] & { month: string }) {
  const { db, wsId, classId, limit } = input;
  const group = await readRoster({ ...input, limit: limit + 1 });
  if (!group) return null;

  const page = group.roster.slice(0, limit);
  const nextCursor =
    group.roster.length > limit ? (page.at(-1)?.user_id ?? null) : null;
  const contactIds = page.map(({ user_id }) => user_id);
  if (!contactIds.length) return { data: [], nextCursor };

  const { data: config, error: configError } = await db
    .rpc('fetch_workspace_invoice_configs', { p_ws_id: wsId })
    .single();
  if (configError) throw configError;

  const blockedGroups = config.blocked_pending_group_ids ?? [];
  const groupExcluded = blockedGroups.includes(classId);
  const memberHiddenGroups =
    groupExcluded || !blockedGroups.length
      ? []
      : await listMemberHiddenGroupIds(db, wsId, blockedGroups);
  const [outstanding, completed, blocked] = await Promise.all([
    groupExcluded
      ? null
      : db
          .rpc('get_pending_invoices_base', {
            p_ws_id: wsId,
            p_use_attendance_based: config.use_attendance_based,
          })
          .select('user_id')
          .eq('group_id', classId)
          .eq('month', month)
          .in('user_id', contactIds)
          .limit(limit),
    db
      .from('finance_invoices')
      .select(
        'customer_id, subscription_months, valid_until, class:finance_invoice_user_groups!inner(user_group_id)'
      )
      .eq('ws_id', wsId)
      .eq('class.user_group_id', classId)
      .in('customer_id', contactIds)
      .not('completed_at', 'is', null)
      .or('subscription_months.not.is.null,valid_until.not.is.null')
      .limit(ledgerLimit)
      .overrideTypes<Payment[], { merge: false }>(),
    memberHiddenGroups.length
      ? db
          .from('workspace_user_groups_users')
          .select(
            `user_id, group:workspace_user_groups!${groupLink}!inner(ws_id)`
          )
          .eq('group.ws_id', wsId)
          .in('group_id', memberHiddenGroups)
          .in('user_id', contactIds)
          .limit(ledgerLimit)
      : null,
  ]);

  const error = outstanding?.error ?? completed.error ?? blocked?.error;
  if (error) throw error;
  if (
    !completed.data ||
    (outstanding && !outstanding.data) ||
    (blocked && !blocked.data)
  ) {
    throw new Error('Class tuition read returned incomplete Finance evidence');
  }
  if (
    completed.data.length >= ledgerLimit ||
    (blocked?.data?.length ?? 0) >= ledgerLimit
  ) {
    throw new Error('Class tuition read exceeded the ledger page limit');
  }

  const pendingIds = new Set(outstanding?.data?.map(({ user_id }) => user_id));
  const excludedIds = new Set(blocked?.data?.map(({ user_id }) => user_id));
  const coverageByContact = new Map<string, TuitionCoverage[]>();
  for (const invoice of completed.data) {
    const coverage = coverageByContact.get(invoice.customer_id) ?? [];
    coverage.push(invoice);
    coverageByContact.set(invoice.customer_id, coverage);
  }
  const timezone = group.workspace?.timezone;
  const currentMonth = workspaceDay(new Date(), timezone).slice(0, 7);
  const firstMonth = classDay(group.starting_date, timezone)?.slice(0, 7);
  const endMonth =
    classDay(group.ending_date, timezone)?.slice(0, 7) ?? currentMonth;

  return {
    data: page.map(({ user_id, created_at }) => {
      const joinedMonth = created_at
        ? workspaceDay(new Date(created_at), timezone).slice(0, 7)
        : currentMonth;
      const startMonth = firstMonth ?? joinedMonth;
      const inClassPeriod =
        month >= joinedMonth &&
        month >= startMonth &&
        month <= endMonth &&
        month <= currentMonth;
      const status =
        pendingIds.has(user_id) && !excludedIds.has(user_id)
          ? 'pending'
          : inClassPeriod &&
              hasCompletedTuitionCoverage(
                month,
                coverageByContact.get(user_id) ?? []
              )
            ? 'paid'
            : groupExcluded || excludedIds.has(user_id)
              ? 'excluded'
              : 'no_billable_activity';
      return { contact_id: user_id, status };
    }),
    nextCursor,
  };
}
