import type { Database } from '@tuturuuu/types/supabase';
import { nameWithoutEmail } from '@tuturuuu/utils/person-names';
import { hideAddresses } from '../routes/users/reports/report-private-fields';

type ReportRow =
  Database['private']['Views']['external_user_monthly_reports_workspace_view']['Row'];

/** Columns the list of a student's reports shows. */
export const REPORT_LIST_FIELDS =
  'id, title, report_approval_status, cadence, period_start, period_end, delivered_at';

/** Columns the report editor shows. */
export const REPORT_DETAIL_FIELDS =
  'id, user_id, group_id, group_name, title, content, feedback, score, scores, created_at, cadence, period_start, delivered_at, delivery_status, last_delivery_error, report_approval_status, rejection_reason, creator_full_name, user_full_name, user_archived, user_archived_until, user_note';

/** Columns the bulk export prints. */
export const REPORT_EXPORT_FIELDS =
  'id, title, content, feedback, score, group_name, creator_full_name, user_full_name';

export function mapReportListItem(
  report: Pick<
    ReportRow,
    | 'cadence'
    | 'delivered_at'
    | 'id'
    | 'period_end'
    | 'period_start'
    | 'report_approval_status'
    | 'title'
  >
) {
  return {
    id: report.id,
    title: report.title,
    report_approval_status: report.report_approval_status,
    cadence: report.cadence,
    period_start: report.period_start,
    period_end: report.period_end,
    delivered_at: report.delivered_at,
  };
}

/** Without `canViewPrivateInfo`, an email address is not used as a name. */
export function mapReportExportItem(
  report: Pick<
    ReportRow,
    | 'content'
    | 'creator_full_name'
    | 'feedback'
    | 'group_name'
    | 'id'
    | 'score'
    | 'title'
    | 'user_full_name'
  >,
  canViewPrivateInfo: boolean
) {
  const getName = (name: string | null) =>
    canViewPrivateInfo ? name : nameWithoutEmail(name);
  return {
    id: report.id,
    title: report.title,
    content: report.content,
    feedback: report.feedback,
    score: report.score,
    group_name: report.group_name,
    creator_name: getName(report.creator_full_name),
    user_name: getName(report.user_full_name),
  };
}

/**
 * The report as the editor uses it. Without `canViewPrivateInfo` it has no
 * private note, and no email address in a name or a delivery message.
 */
export function mapReportDetail(
  report: Pick<
    ReportRow,
    | 'cadence'
    | 'content'
    | 'created_at'
    | 'creator_full_name'
    | 'delivered_at'
    | 'delivery_status'
    | 'feedback'
    | 'group_id'
    | 'group_name'
    | 'id'
    | 'last_delivery_error'
    | 'period_start'
    | 'rejection_reason'
    | 'report_approval_status'
    | 'score'
    | 'scores'
    | 'title'
    | 'user_archived'
    | 'user_archived_until'
    | 'user_full_name'
    | 'user_id'
    | 'user_note'
  >,
  canViewPrivateInfo: boolean
) {
  const getName = (name: string | null) =>
    canViewPrivateInfo ? name : nameWithoutEmail(name);
  return {
    id: report.id,
    user_id: report.user_id,
    group_id: report.group_id,
    group_name: report.group_name,
    title: report.title,
    content: report.content,
    feedback: report.feedback,
    score: report.score,
    scores: report.scores,
    created_at: report.created_at,
    cadence: report.cadence,
    period_start: report.period_start,
    delivered_at: report.delivered_at,
    delivery_status: report.delivery_status,
    last_delivery_error: canViewPrivateInfo
      ? report.last_delivery_error
      : hideAddresses(report.last_delivery_error),
    report_approval_status: report.report_approval_status,
    rejection_reason: report.rejection_reason,
    creator_name: getName(report.creator_full_name),
    user_name: getName(report.user_full_name),
    user_archived: report.user_archived,
    user_archived_until: report.user_archived_until,
    user_note: canViewPrivateInfo ? report.user_note : null,
  };
}

interface DashboardPerson {
  archived?: boolean | null;
  archived_until?: string | null;
  full_name?: string | null;
  id: string;
  note?: string | null;
}

/**
 * A student in the dashboard's picker. Only the selected student has the
 * private note, for viewers who may see it.
 */
export function mapDashboardPerson(
  person: DashboardPerson,
  {
    canViewPrivateInfo,
    selectedUserId,
  }: { canViewPrivateInfo: boolean; selectedUserId?: string }
) {
  return {
    id: person.id,
    full_name: canViewPrivateInfo
      ? person.full_name
      : nameWithoutEmail(person.full_name),
    archived: person.archived ?? undefined,
    archived_until: person.archived_until,
    note:
      canViewPrivateInfo && person.id === selectedUserId
        ? (person.note ?? undefined)
        : undefined,
  };
}

/** A group manager in the dashboard: id and name. */
export function mapDashboardManager(
  manager: { full_name?: string | null; id: string },
  canViewPrivateInfo: boolean
) {
  return {
    id: manager.id,
    full_name:
      (canViewPrivateInfo
        ? manager.full_name
        : nameWithoutEmail(manager.full_name)) ?? null,
  };
}
