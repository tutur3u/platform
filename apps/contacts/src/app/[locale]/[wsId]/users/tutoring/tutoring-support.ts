import {
  checkWorkspacePermission,
  listTutoringSessions,
  listWorkspaceUserGroupMembers,
  listWorkspaceUserGroups,
  type TutoringSessionRecord,
  type WorkspaceUserGroupRosterMember,
} from '@tuturuuu/internal-api';
import {
  getTutoringPolicy,
  listTutoringTeachers,
} from '@tuturuuu/internal-api/tutoring';
import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';

interface Learner {
  id: string;
  name: string;
}

export interface SupportRoster {
  policy: TutoringPolicy;
  learners: Learner[];
  supportIds: string[];
  tutorIds: string[];
}

type Session = Pick<
  TutoringSessionRecord,
  'session_date' | 'start_time' | 'reason_type'
>;

export interface SupportRow {
  learner: Learner;
  group: { id: string; name: string };
  last?: Session;
  next?: Session;
  overdue?: Session;
  hasHistory: boolean;
}

const PAGE_SIZE = 100;
type SupportReadOptions = [
  options?: { signal: AbortSignal; maxRetries: number },
];

// Roster pages report the number on this page, not a total.
export async function loadSupportRoster(
  wsId: string,
  assertActive: () => void,
  ...options: SupportReadOptions
): Promise<SupportRoster> {
  assertActive();
  const { policy } = await getTutoringPolicy(wsId, ...options);
  const { supportGroupIds, tutorGroupIds } = policy;
  const learners = new Map<string, Learner>();
  const supportIds: string[] = [];
  if (supportGroupIds.length) {
    assertActive();
    const groups = await listWorkspaceUserGroups(
      wsId,
      {
        ids: supportGroupIds,
        status: 'active',
        pageSize: 200,
      },
      ...options
    );
    if (groups.count !== groups.data.length)
      throw new Error('Incomplete group list');
    for (const group of groups.data) {
      if (group.archived || !supportGroupIds.includes(group.id)) continue;
      supportIds.push(group.id);
      const seen = new Set<string>();
      let offset = 0;
      for (;;) {
        assertActive();
        const { data, next } = await listWorkspaceUserGroupMembers(
          wsId,
          group.id,
          { offset, limit: PAGE_SIZE },
          ...options
        );
        for (const member of data) {
          if (seen.has(member.id)) throw new Error('Support roster changed');
          seen.add(member.id);
          if (isCurrentLearner(member)) {
            learners.set(member.id, {
              id: member.id,
              name:
                member.full_name?.trim() || member.display_name?.trim() || '',
            });
          }
        }
        if (next === undefined) break;
        if (!data.length || next !== offset + data.length)
          throw new Error('Invalid roster page');
        offset = next;
      }
    }
  }
  assertActive();
  return {
    policy,
    learners: [...learners.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
    ),
    supportIds,
    tutorIds: tutorGroupIds,
  };
}

// The group roster returns archive fields in addition to the shared member type.
function isCurrentLearner(
  member: WorkspaceUserGroupRosterMember & {
    archived?: boolean;
    archived_until?: string | null;
  }
) {
  return (
    member.role !== 'TEACHER' &&
    !member.archived &&
    !(member.archived_until && Date.parse(member.archived_until) > Date.now())
  );
}

async function readPages<T extends { id: string }>(
  read: (page: number) => Promise<{ data: T[]; count: number }>,
  visit: (item: T) => void,
  assertActive: () => void
) {
  const seen = new Set<string>();
  let total: number | undefined;
  for (let page = 1; ; page++) {
    assertActive();
    const { data, count } = await read(page);
    total ??= count;
    if (
      count !== total ||
      data.length !== Math.min(PAGE_SIZE, count - seen.size)
    ) {
      throw new Error('Incomplete tutoring page');
    }
    for (const item of data) {
      if (seen.has(item.id)) throw new Error('Tutoring list changed');
      seen.add(item.id);
      visit(item);
    }
    if (seen.size === count) return;
  }
}

function timeOf(session: Session) {
  return session.session_date + 'T' + session.start_time;
}

async function loadLearner(
  wsId: string,
  learner: Learner,
  roster: SupportRoster,
  today: string,
  assertActive: () => void,
  ...options: SupportReadOptions
) {
  const classes = new Map<string, SupportRow>();
  const support = new Map<string, SupportRow>();
  await readPages(
    (page) =>
      listWorkspaceUserGroups(
        wsId,
        {
          userId: learner.id,
          status: 'active',
          page,
          pageSize: PAGE_SIZE,
        },
        ...options
      ),
    (group) => {
      if (
        group.archived ||
        group.managers?.some((teacher) => teacher.id === learner.id)
      )
        return;
      const isSupport = roster.supportIds.includes(group.id);
      if (!isSupport && roster.tutorIds.includes(group.id)) return;
      const target = isSupport ? support : classes;
      target.set(group.id, {
        learner,
        group: { id: group.id, name: group.name },
        hasHistory: false,
      });
    },
    assertActive
  );
  if (!support.size) throw new Error('Support membership changed');
  // Match supportQueueKeys. Without a regular class the support group itself
  // owns the booking, so its sessions must stay visible between suggestions.
  const rows = classes.size ? classes : support;
  await readPages(
    (page) =>
      listTutoringSessions(
        wsId,
        {
          studentUserId: learner.id,
          page,
          pageSize: PAGE_SIZE,
        },
        ...options
      ),
    ({
      group_id,
      student_user_id,
      session_date,
      start_time,
      reason_type,
      attendance_status,
    }) => {
      const row = rows.get(group_id);
      if (!row || student_user_id !== learner.id) return;
      row.hasHistory = true;
      const slot = { session_date, start_time, reason_type };
      if (
        attendance_status === 'DONE' &&
        (!row.last || timeOf(slot) > timeOf(row.last))
      )
        row.last = slot;
      if (
        attendance_status === 'PENDING' &&
        session_date >= today &&
        (!row.next || timeOf(slot) < timeOf(row.next))
      )
        row.next = slot;
      if (
        attendance_status === 'PENDING' &&
        session_date < today &&
        (!row.overdue || timeOf(slot) > timeOf(row.overdue))
      )
        row.overdue = slot;
    },
    assertActive
  );
  return [...rows.values()];
}

export async function loadSupportPage(
  wsId: string,
  roster: SupportRoster,
  learners: Learner[],
  today: string,
  assertActive: () => void,
  canManage = false,
  ...options: SupportReadOptions
) {
  const checkScope = () =>
    options[0]
      ? checkWorkspacePermission(wsId, 'view_payroll', undefined, options[0])
      : checkWorkspacePermission(wsId, 'view_payroll');
  assertActive();
  const scope = await checkScope();
  assertActive();
  const restricted =
    canManage &&
    roster.policy.restrictWeakContentEditors &&
    !(await checkWorkspacePermission(wsId, 'update_user_groups')).hasPermission;
  let selfId: string | undefined;
  if (canManage && !restricted && !scope.hasPermission) {
    assertActive();
    // For a self-only account the teachers endpoint scopes even an unfiltered
    // search to the linked teacher. Never guess from a list of candidates.
    const teachers = await listTutoringTeachers(wsId, {
      tutorsOnly: false,
      pageSize: 2,
    });
    if (teachers.count === 1 && teachers.data.length === 1)
      selfId = teachers.data[0]?.id;
  }
  const rows: SupportRow[] = [];
  // Each learner's reads are sequential. Only visible learners need history.
  for (let i = 0; i < learners.length; i += 4) {
    const batch = await Promise.all(
      learners
        .slice(i, i + 4)
        .map((learner) =>
          loadLearner(wsId, learner, roster, today, assertActive, ...options)
        )
    );
    rows.push(...batch.flat());
  }
  assertActive();
  // The sessions endpoint enforces teacher scope. Never infer an empty history
  // from a result scoped to the signed-in teacher.
  const { hasPermission } = await checkScope();
  assertActive();
  if (scope.hasPermission !== hasPermission)
    throw new Error('Session access changed');
  return { rows, restricted, selfId, limited: hasPermission !== true };
}
