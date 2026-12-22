'use client';

import {
  CircleCheck,
  CircleX,
  MessageSquareText,
  MoreHorizontal,
  RotateCcw,
  Trash2,
  UserPen,
  UserX,
} from '@tuturuuu/icons';
import type {
  TutoringAttendanceStatus,
  TutoringSessionRecord,
} from '@tuturuuu/internal-api';
import { resolveTutoringSessionCampus } from '@tuturuuu/internal-api/tutoring-learner-preferences';
import {
  getTutoringShiftLabel,
  type TutoringPolicy,
} from '@tuturuuu/internal-api/tutoring-policy';
import { Button } from '@tuturuuu/ui/button';
import type { ColumnDef } from '@tuturuuu/ui/custom/tables/data-table';
import { DataTableColumnHeader } from '@tuturuuu/ui/custom/tables/data-table-column-header';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import type { useTranslations } from 'next-intl';
import { TutoringReasonBadge, TutoringStatusBadge } from './tutoring-badges';
import { formatSessionTimeRange } from './tutoring-filters';
import { TutoringSessionContent } from './tutoring-session-content';
import { getDisplayName } from './tutoring-types';

export interface TutoringSessionColumnActions {
  canManage: boolean;
  /** Mirrors the server: only payroll viewers may hand a session to someone else. */
  canReassignTeacher: boolean;
  isMarking: boolean;
  locale: string;
  policy: TutoringPolicy;
  onChangeTeacher: (session: TutoringSessionRecord) => void;
  onEditContent: (session: TutoringSessionRecord) => void;
  onDelete: (session: TutoringSessionRecord) => void;
  onMark: (id: string, status: TutoringAttendanceStatus) => void;
  onParentMessage: (session: TutoringSessionRecord) => void;
  t: ReturnType<typeof useTranslations>;
  tableT: ReturnType<typeof useTranslations>;
}

function formatWeekday(isoDate: string, locale: string) {
  const [year, month, day] = isoDate
    .split('-')
    .map((part) => Number.parseInt(part, 10));

  if (!(year && month && day)) return '';

  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(
      new Date(year, month - 1, day)
    );
  } catch {
    return '';
  }
}

function SessionActionsCell({
  actions,
  session,
}: {
  actions: TutoringSessionColumnActions;
  session: TutoringSessionRecord;
}) {
  const {
    canManage,
    canReassignTeacher,
    isMarking,
    onChangeTeacher,
    onDelete,
    onEditContent,
    onMark,
    onParentMessage,
    t,
  } = actions;
  const isPending = session.attendance_status === 'PENDING';

  return (
    <div className="flex items-center justify-end gap-1">
      {canManage && isPending ? (
        <Button
          className="h-8"
          disabled={isMarking}
          onClick={() => onMark(session.id, 'DONE')}
          size="sm"
          variant="outline"
        >
          <CircleCheck className="h-4 w-4 text-dynamic-green" />
          {t('mark_done')}
        </Button>
      ) : null}

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t('actions')}
            className="h-8 w-8"
            size="icon"
            variant="ghost"
          >
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            disabled={!canManage}
            onClick={() => onEditContent(session)}
          >
            <MessageSquareText className="h-4 w-4" />
            {t('edit_content')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canManage}
            onClick={() => onParentMessage(session)}
          >
            <MessageSquareText className="h-4 w-4" />
            {t('parent_message')}
          </DropdownMenuItem>
          {canManage && canReassignTeacher && isPending ? (
            <DropdownMenuItem
              disabled={isMarking}
              onClick={() => onChangeTeacher(session)}
            >
              <UserPen className="h-4 w-4" />
              {t('change_teacher')}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={
              !canManage || isMarking || session.attendance_status === 'DONE'
            }
            onClick={() => onMark(session.id, 'DONE')}
          >
            <CircleCheck className="h-4 w-4 text-dynamic-green" />
            {t('mark_done')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={
              !canManage || isMarking || session.attendance_status === 'NO_SHOW'
            }
            onClick={() => onMark(session.id, 'NO_SHOW')}
          >
            <UserX className="h-4 w-4 text-dynamic-red" />
            {t('mark_no_show')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={
              !canManage ||
              isMarking ||
              session.attendance_status === 'CANCELLED'
            }
            onClick={() => onMark(session.id, 'CANCELLED')}
          >
            <CircleX className="h-4 w-4" />
            {t('mark_cancelled')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canManage || isMarking || isPending}
            onClick={() => onMark(session.id, 'PENDING')}
          >
            <RotateCcw className="h-4 w-4" />
            {t('mark_pending')}
          </DropdownMenuItem>
          {canManage &&
          (session.attendance_status === 'PENDING' ||
            session.attendance_status === 'CANCELLED') ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive"
                onClick={() => onDelete(session)}
              >
                <Trash2 className="h-4 w-4" />
                {t('delete_session')}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function buildTutoringSessionColumns(
  actions: TutoringSessionColumnActions
) {
  const { locale, policy, t, tableT } = actions;

  // Every column is server-ordered and server-paginated: client-side sorting
  // would silently reorder only the page in hand. Order is chosen through the
  // date-range preset, which drives `sortOrder` on the request.
  return [
    {
      accessorKey: 'session_date',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} t={tableT} title={t('when')} />
      ),
      cell: ({ row }) => (
        <div className="min-w-36">
          <p className="font-medium">
            {row.original.session_date}
            <span className="ml-1.5 font-normal text-muted-foreground text-xs">
              {formatWeekday(row.original.session_date, locale)}
            </span>
          </p>
          {getTutoringShiftLabel(
            policy,
            row.original.session_date,
            row.original.start_time
          ) ? (
            <p className="text-primary text-xs">
              {getTutoringShiftLabel(
                policy,
                row.original.session_date,
                row.original.start_time
              )}
            </p>
          ) : null}
          <p className="text-muted-foreground text-xs tabular-nums">
            {formatSessionTimeRange(
              row.original.start_time,
              row.original.duration_minutes
            )}
            <span className="ml-1.5">
              ({t('minutes_short', { count: row.original.duration_minutes })})
            </span>
          </p>
        </div>
      ),
    },
    {
      id: 'campus',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} t={tableT} title={t('campus')} />
      ),
      cell: ({ row }) => (
        <span className="text-sm">
          {resolveTutoringSessionCampus(
            policy,
            row.original.group_id,
            row.original.group?.name,
            row.original.learner_campus
          ) ?? '—'}
        </span>
      ),
    },
    {
      id: 'student',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          t={tableT}
          title={t('student')}
        />
      ),
      cell: ({ row }) => (
        <div className="min-w-40">
          <p className="font-medium">{getDisplayName(row.original.student)}</p>
          <p className="truncate text-muted-foreground text-xs">
            {row.original.group?.name ?? '-'}
          </p>
        </div>
      ),
    },
    {
      id: 'teacher',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          t={tableT}
          title={t('teacher')}
        />
      ),
      cell: ({ row }) => getDisplayName(row.original.teacher),
    },
    {
      accessorKey: 'reason_type',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} t={tableT} title={t('reason')} />
      ),
      cell: ({ row }) => (
        <div className="min-w-32 space-y-1">
          <TutoringReasonBadge reason={row.original.reason_type} />
          {row.original.content ? (
            <TutoringSessionContent
              content={row.original.content}
              key={row.original.id}
            />
          ) : null}
          {row.original.content_linked ? (
            <p className="text-muted-foreground text-xs italic">
              {t('content_linked_badge')}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      accessorKey: 'attendance_status',
      enableSorting: false,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} t={tableT} title={t('status')} />
      ),
      cell: ({ row }) => (
        <TutoringStatusBadge status={row.original.attendance_status} />
      ),
    },
    {
      id: 'actions',
      header: () => <div className="text-right">{t('actions')}</div>,
      cell: ({ row }) => (
        <SessionActionsCell actions={actions} session={row.original} />
      ),
    },
  ] satisfies ColumnDef<TutoringSessionRecord>[];
}
