import { getFinanceRouteContext } from '@/lib/invoice-route-access';
import { resolveFinanceRouteAuthContext } from '@tuturuuu/finance-core/route-auth';
import { getContactsGroupReadScope } from '@tuturuuu/users-core/lib/user-groups/contacts-read-scope';
import { listCountedMarks } from '@tuturuuu/users-core/lib/user-groups/counted-marks';
import { listPlannedUserGroupSessionDatesByGroupIds } from '@tuturuuu/users-core/lib/user-groups/planned-session-dates';
import {
  classDay,
  resolveClassTimezone,
  workspaceDay,
} from '@tuturuuu/utils/class-day';
import { connection, NextResponse } from 'next/server';
import { readSubscriptionPages } from './read-pages';

interface Params {
  params: Promise<{
    wsId: string;
  }>;
}

function getComparableTimestamp(value: string | null | undefined) {
  if (!value) return 0;
  const timestamp = new Date(value).getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

/**
 * Older invoices store a paid-until moment. The pending tuition SQL function
 * reads it in Vietnam time in every workspace, so 17:00 UTC on 30 June is 1 July
 * and June is paid. The form takes the day as written here.
 */
function paidUntilDay(value: string | null) {
  if (!value || getComparableTimestamp(value) === 0) return null;
  return workspaceDay(new Date(value), 'Asia/Ho_Chi_Minh');
}

const MAX_PREPAID_MONTH_COUNT = 12;
const MONTH_VALUE_PATTERN = /^(\d{4})-(\d{2})$/;

function resolveMonthCount(
  value: string | null
):
  | { monthCount: number; error?: never }
  | { error: string; monthCount?: never } {
  if (!value) return { monthCount: 1 };

  const monthCount = Number(value);
  if (
    !Number.isInteger(monthCount) ||
    monthCount < 1 ||
    monthCount > MAX_PREPAID_MONTH_COUNT
  ) {
    return {
      error: `monthCount must be an integer between 1 and ${MAX_PREPAID_MONTH_COUNT}`,
    };
  }

  return { monthCount };
}

function formatMonthStartDate(year: number, month: number) {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

function addMonthsToMonthStart(
  year: number,
  month: number,
  monthCount: number
) {
  const totalMonthIndex = year * 12 + (month - 1) + monthCount;
  const nextYear = Math.floor(totalMonthIndex / 12);
  const nextMonth = (totalMonthIndex % 12) + 1;

  return formatMonthStartDate(nextYear, nextMonth);
}

function resolveMonthDateRange(month: string, monthCount: number) {
  const monthMatch = MONTH_VALUE_PATTERN.exec(month);
  if (!monthMatch) return null;

  const [, yearValue, monthValue] = monthMatch;
  const year = Number(yearValue);
  const monthNumber = Number(monthValue);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthNumber) ||
    monthNumber < 1 ||
    monthNumber > 12
  ) {
    return null;
  }

  return {
    endDate: addMonthsToMonthStart(year, monthNumber, monthCount),
    startDate: formatMonthStartDate(year, monthNumber),
  };
}

export async function GET(req: Request, { params }: Params) {
  await connection();
  const { wsId } = await params;
  const access = await getFinanceRouteContext(
    req,
    wsId,
    await resolveFinanceRouteAuthContext(req)
  );

  if (access.response) {
    return access.response;
  }

  const { normalizedWsId, permissions, sbAdmin } = access.context;

  if (permissions.withoutPermission('create_invoices')) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 403 });
  }

  const requestUrl = new URL(req.url);
  const userId = requestUrl.searchParams.get('userId')?.trim();
  const month = requestUrl.searchParams.get('month')?.trim();
  const monthCountResult = resolveMonthCount(
    requestUrl.searchParams.get('monthCount')
  );
  const groupIds = requestUrl.searchParams
    .getAll('groupIds')
    .map((groupId) => groupId.trim())
    .filter(Boolean);

  if (!userId || !month || groupIds.length === 0) {
    return NextResponse.json({
      attendance: [],
      latestInvoices: [],
      scheduledSessionsByGroupId: {},
    });
  }

  if ('error' in monthCountResult) {
    return NextResponse.json(
      { message: monthCountResult.error },
      { status: 400 }
    );
  }

  const monthDateRange = resolveMonthDateRange(
    month,
    monthCountResult.monthCount
  );

  if (!monthDateRange) {
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  const { data: validGroups, error: validGroupsError } = await sbAdmin
    .from('workspace_user_groups_users')
    .select(
      'group_id, created_at, workspace_user_groups!workspace_user_roles_users_role_id_fkey!inner(ws_id, starting_date, ending_date)'
    )
    .eq('user_id', userId)
    .eq('role', 'STUDENT')
    .eq('workspace_user_groups.ws_id', normalizedWsId)
    .in('group_id', groupIds);

  if (validGroupsError) {
    console.error(
      'Error fetching valid groups for subscription invoice context:',
      validGroupsError
    );
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  const validGroupIds = (validGroups ?? [])
    .map((row) => row.group_id)
    .filter((groupId): groupId is string => !!groupId);

  if (validGroupIds.length === 0) {
    return NextResponse.json({
      attendance: [],
      latestInvoices: [],
      scheduledSessionsByGroupId: {},
    });
  }

  const [attendanceResponse, latestInvoicesResponse] = await Promise.all([
    readSubscriptionPages((offset, limit) =>
      sbAdmin
        .from('user_group_attendance')
        .select('date, status, group_id, session_id', { count: 'exact' })
        .in('group_id', validGroupIds)
        .eq('user_id', userId)
        .gte('date', monthDateRange.startDate)
        .lt('date', monthDateRange.endDate)
        .order('date')
        .order('group_id')
        .range(offset, offset + limit - 1)
    ),
    readSubscriptionPages((offset, limit) =>
      sbAdmin
        .from('finance_invoice_user_groups')
        .select(
          'user_group_id, finance_invoices!inner(valid_until, created_at, completed_at, subscription_months)',
          { count: 'exact' }
        )
        .in('user_group_id', validGroupIds)
        .eq('finance_invoices.customer_id', userId)
        .eq('finance_invoices.ws_id', normalizedWsId)
        .not('finance_invoices.completed_at', 'is', null)
        .order('invoice_id')
        .order('user_group_id')
        .range(offset, offset + limit - 1)
    ),
  ]);

  if (attendanceResponse.error) {
    console.error(
      'Error fetching subscription attendance context:',
      attendanceResponse.error
    );
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  if (latestInvoicesResponse.error) {
    console.error(
      'Error fetching subscription invoice history context:',
      latestInvoicesResponse.error
    );
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  const { data: workspace, error: workspaceError } = await sbAdmin
    .from('workspaces')
    .select('timezone')
    .eq('id', normalizedWsId)
    .single();
  if (workspaceError) {
    console.error(
      'Error fetching workspace timezone for subscription invoice:',
      workspaceError
    );
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  // Billed days run from the later of the class's first day and the day the
  // student joined, up to the class's last day. The pending tuition SQL function
  // has the same rule.
  const timezone = resolveClassTimezone(workspace?.timezone);
  const billedDays = new Map(
    (validGroups ?? []).map((row) => {
      const group = row.workspace_user_groups;
      const joined = workspaceDay(
        row.created_at ? new Date(row.created_at) : new Date(),
        timezone
      );
      const starts = classDay(group.starting_date, timezone);
      return [
        row.group_id,
        {
          first: starts && starts > joined ? starts : joined,
          last: classDay(group.ending_date, timezone),
        },
      ];
    })
  );
  const isBilledDay = (groupId: string, date: string) => {
    const days = billedDays.get(groupId);
    return !!days && date >= days.first && (!days.last || date <= days.last);
  };

  // Expand the UTC query window so sessions near local midnight remain visible.
  // The returned dates are then constrained to the requested civil months.
  const from = new Date(
    Date.parse(`${monthDateRange.startDate}T00:00:00Z`) - 86_400_000
  ).toISOString();
  const to = new Date(
    Date.parse(`${monthDateRange.endDate}T00:00:00Z`) + 86_400_000
  ).toISOString();
  const excludedLessons = new Map<string, string>();
  let attendance: { date: string; group_id: string; status: string }[];
  let scheduledSessionsByGroupId: Record<string, string[]>;
  try {
    const marks = await listCountedMarks(
      sbAdmin,
      normalizedWsId,
      attendanceResponse.data ?? []
    );
    const noteExcludedLesson = (groupId: string, date: string) => {
      const last = billedDays.get(groupId)?.last;
      if (
        last &&
        date > last &&
        date >= monthDateRange.startDate &&
        date < monthDateRange.endDate
      ) {
        excludedLessons.set(groupId, last);
      }
    };
    for (const mark of marks) noteExcludedLesson(mark.group_id, mark.date);
    attendance = marks
      .filter(({ date, group_id }) => isBilledDay(group_id, date))
      .map(({ date, group_id, status }) => ({ date, group_id, status }));
    const plannedDates = await listPlannedUserGroupSessionDatesByGroupIds({
      from,
      groupIds: validGroupIds,
      supabase: sbAdmin,
      timezone,
      to,
      wsId: normalizedWsId,
    });
    for (const [groupId, dates] of plannedDates) {
      for (const date of dates) noteExcludedLesson(groupId, date);
    }
    scheduledSessionsByGroupId = Object.fromEntries(
      Array.from(plannedDates, ([groupId, dates]) => [
        groupId,
        dates.filter(
          (date) =>
            date >= monthDateRange.startDate &&
            date < monthDateRange.endDate &&
            isBilledDay(groupId, date)
        ),
      ])
    );
  } catch (error) {
    console.error('Error fetching subscription sessions:', error);
    return NextResponse.json(
      { message: 'Error fetching subscription invoice context' },
      { status: 500 }
    );
  }

  const sortedRows = (latestInvoicesResponse.data ?? [])
    .filter(
      (row) =>
        row.finance_invoices?.completed_at &&
        row.finance_invoices.subscription_months == null &&
        getComparableTimestamp(row.finance_invoices?.valid_until) > 0
    )
    .slice()
    .sort((a, b) => {
      const aValidUntil = getComparableTimestamp(
        a.finance_invoices?.valid_until
      );
      const bValidUntil = getComparableTimestamp(
        b.finance_invoices?.valid_until
      );

      if (aValidUntil !== bValidUntil) {
        return bValidUntil - aValidUntil;
      }

      const aCreatedAt = getComparableTimestamp(a.finance_invoices?.created_at);
      const bCreatedAt = getComparableTimestamp(b.finance_invoices?.created_at);
      return bCreatedAt - aCreatedAt;
    });

  const latestInvoicesMap = new Map<
    string,
    { group_id: string; valid_until: string | null; created_at: string }
  >();

  sortedRows.forEach((row) => {
    const groupId = row.user_group_id;
    if (groupId && !latestInvoicesMap.has(groupId)) {
      latestInvoicesMap.set(groupId, {
        group_id: groupId,
        valid_until: paidUntilDay(row.finance_invoices?.valid_until ?? null),
        created_at: row.finance_invoices?.created_at ?? '',
      });
    }
  });

  let editableGroupIds: string[] = [];
  if (
    excludedLessons.size &&
    !permissions.withoutPermission('update_user_groups')
  ) {
    try {
      const scope = await getContactsGroupReadScope(
        permissions,
        access.context.user.id
      );
      const readable = scope && new Set(scope);
      editableGroupIds = [...excludedLessons.keys()].filter(
        (id) => !readable || readable.has(id)
      );
    } catch {
      // Schedule links are optional. Keep invoice details available without them.
      console.warn('Could not determine readable class schedules');
    }
  }

  return NextResponse.json({
    attendance,
    ...(excludedLessons.size > 0 && {
      classEndDates: Object.fromEntries(excludedLessons),
      editableGroupIds,
    }),
    scheduledSessionsByGroupId,
    latestInvoices: [
      ...Array.from(latestInvoicesMap.values()),
      ...(latestInvoicesResponse.data ?? [])
        .filter(
          (row) =>
            row.finance_invoices?.completed_at &&
            row.finance_invoices.subscription_months != null
        )
        .map((row) => ({
          group_id: row.user_group_id,
          valid_until: paidUntilDay(row.finance_invoices.valid_until),
          created_at: row.finance_invoices.created_at,
          covered_months: row.finance_invoices.subscription_months,
        })),
    ],
  });
}
