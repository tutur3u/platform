import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  type InternalApiQuery,
} from './client';
import {
  InternalApiError,
  parseInternalApiError,
} from './internal-api-error';
import type { TutoringPolicy } from './tutoring-policy';

export type TutoringReasonType = 'ABSENT_RECOVERY' | 'WEAK_SUPPORT' | 'CUSTOM';
export type TutoringAttendanceStatus =
  | 'PENDING'
  | 'DONE'
  | 'NO_SHOW'
  | 'CANCELLED';

export interface TutoringSessionRecord {
  id: string;
  group_id: string;
  student_user_id: string;
  teacher_user_id: string | null;
  session_date: string;
  start_time: string;
  duration_minutes: number;
  reason_type: TutoringReasonType;
  reason_detail: string;
  content: string;
  /** True while a pending make-up session follows the missed lesson's notes. */
  content_linked?: boolean;
  attendance_status: TutoringAttendanceStatus;
  parent_message_preview: string;
  /** The learner's own tutoring campus, when staff set one. */
  learner_campus?: string | null;
  source_feedback_id: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  group: { id: string; name: string | null } | null;
  student: {
    id: string;
    full_name: string | null;
    display_name: string | null;
    email: string | null;
  } | null;
  teacher: {
    id: string;
    full_name: string | null;
    display_name: string | null;
    email: string | null;
  } | null;
}

export interface TutoringQueueItem {
  group_id: string;
  student_user_id: string;
  group_name: string;
  student_name: string;
  reason_type: 'ABSENT_RECOVERY' | 'WEAK_SUPPORT' | 'BOTH';
  absence_deficit: number;
  missed_class_dates: string[];
  feedback_content: string;
  feedback_created_at: string | null;
  source_feedback_id: string | null;
  /** The flagged feedback `feedback_content` was read from (the triggering one). */
  content_feedback_id?: string | null;
  /** Class notes (`YYYY-MM-DD: notes`) on the missed dates; empty when none. */
  missed_lesson_content?: string;
  /** Class posts (`YYYY-MM-DD: title` and body) created on the missed dates. */
  missed_post_content?: string;
  /** `missed_lesson_content` split per missed date (one make-up session each). */
  missed_lesson_by_date?: Record<string, string>;
  /** `missed_post_content` split per missed date. */
  missed_post_by_date?: Record<string, string>;
  /** Missed dates with neither class session notes nor a class post. */
  missing_lesson_dates?: string[];
  content_review_due: boolean;
  content_unchanged_since: string | null;
  review_only: boolean;
  /**
   * The learner is in a needs-tutoring group. Ending weak support cannot take
   * them off the queue; staff remove them from the group instead.
   */
  support_group?: boolean;
  /** The learner's tutoring weekdays (Sunday is 0); omitted means every day. */
  available_weekdays?: number[];
}

export interface TutoringQueueSummary {
  absent: number;
  weak: number;
  review_due: number;
}

export interface TutoringDetailedExportRow {
  id: string;
  date: string;
  time: string;
  duration_minutes: number;
  reason_type: TutoringReasonType;
  attendance_status: TutoringAttendanceStatus;
  content: string;
  group_name: string;
  student_name: string;
  teacher_name: string;
  teacher_user_id?: string | null;
  /** Resolved tutoring campus: learner, then class mapping, then class name. */
  campus?: string | null;
}

export interface TutoringPayrollExportRow {
  teacher_name: string;
  completed_sessions: number;
  total_minutes: number;
  total_cong: number;
}

export interface ListTutoringSessionsParams extends InternalApiQuery {
  fromDate?: string;
  toDate?: string;
  teacherId?: string;
  groupId?: string;
  studentUserId?: string;
  reasonType?: TutoringReasonType;
  attendanceStatus?: TutoringAttendanceStatus;
  /** `asc` lists the nearest session first; defaults to `desc` (newest first). */
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface CreateTutoringSessionPayload {
  groupId: string;
  studentUserId: string;
  teacherUserId?: string | null;
  sessions?: {
    sessionDate: string;
    startTime: string;
    durationMinutes: number;
    teacherUserId?: string | null;
    /** This session's own content; falls back to the payload `content`. */
    content?: string;
  }[];
  sessionDate?: string;
  startTime?: string;
  durationMinutes?: number;
  sessionCount?: number;
  reasonType: TutoringReasonType;
  reasonDetail?: string;
  content?: string;
  attendanceStatus?: TutoringAttendanceStatus;
  sourceFeedbackId?: string | null;
}

export interface UpdateTutoringSessionPayload {
  teacherUserId?: string | null;
  sessionDate?: string;
  startTime?: string;
  durationMinutes?: number;
  reasonType?: TutoringReasonType;
  reasonDetail?: string;
  content?: string;
  attendanceStatus?: TutoringAttendanceStatus;
  parentMessagePreview?: string;
  resolvedAt?: string | null;
}

function basePath(workspaceId: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/tutoring`;
}

export async function getTutoringPolicy(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    policy: TutoringPolicy;
    isConfigured: boolean;
  }>(`${basePath(workspaceId)}/policy`, { cache: 'no-store' });
}

export async function updateTutoringPolicy(
  workspaceId: string,
  policy: TutoringPolicy,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ policy: TutoringPolicy }>(
    `${basePath(workspaceId)}/policy`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(policy),
    }
  );
}

export async function listTutoringSessions(
  workspaceId: string,
  params: ListTutoringSessionsParams = {},
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{
    data: TutoringSessionRecord[];
    count: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }>(`${basePath(workspaceId)}/sessions`, { cache: 'no-store', query: params });
}

/** `code` the tutoring API answers with when a session would overlap another. */
export const TUTORING_SCHEDULING_CONFLICT = 'SCHEDULING_CONFLICT';

/** One submitted session that overlaps a booking of the learner or tutor. */
export interface TutoringSchedulingConflict {
  conflictType: 'teacher' | 'student';
  sessionDate: string;
  startTime: string;
  durationMinutes: number;
  teacherUserId: string | null;
  studentUserId: string;
}

/**
 * Where the clash is: with a session already saved, or between two sessions
 * of the same submission.
 */
export type TutoringConflictSource = 'existing' | 'submitted';

/** A 409 naming which submitted sessions clash, and with whose booking. */
export class TutoringSchedulingConflictError extends InternalApiError {
  constructor(
    base: InternalApiError,
    public readonly conflicts: TutoringSchedulingConflict[],
    public readonly conflictSource: TutoringConflictSource
  ) {
    super(
      base.message,
      base.status,
      base.code,
      base.retryAfter,
      base.existingId,
      base.billingStatus
    );
    this.name = 'TutoringSchedulingConflictError';
    if (base.guardReason) this.guardReason = base.guardReason;
    if (base.meetAiRefusal) this.meetAiRefusal = base.meetAiRefusal;
    if (base.workspaceRequest) this.workspaceRequest = base.workspaceRequest;
  }
}

export function isTutoringSchedulingConflictError(
  error: unknown
): error is TutoringSchedulingConflictError {
  return error instanceof TutoringSchedulingConflictError;
}

function readSchedulingConflicts(value: unknown): TutoringSchedulingConflict[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    if (
      (item.conflictType !== 'teacher' && item.conflictType !== 'student') ||
      typeof item.sessionDate !== 'string' ||
      typeof item.startTime !== 'string' ||
      typeof item.durationMinutes !== 'number' ||
      typeof item.studentUserId !== 'string'
    )
      return [];
    return [
      {
        conflictType: item.conflictType,
        durationMinutes: item.durationMinutes,
        sessionDate: item.sessionDate,
        startTime: item.startTime,
        studentUserId: item.studentUserId,
        teacherUserId:
          typeof item.teacherUserId === 'string' ? item.teacherUserId : null,
      },
    ];
  });
}

/**
 * Every refusal parses as any internal API error does; a scheduling conflict
 * additionally carries the clashing sessions from its body.
 */
async function parseTutoringWriteError(response: Response) {
  // Read the body copy first: the shared parser consumes the original.
  const copy =
    response.status === 409 && typeof response.clone === 'function'
      ? response.clone()
      : null;
  const base = await parseInternalApiError(response);
  if (base.code !== TUTORING_SCHEDULING_CONFLICT) return base;
  let data: unknown = null;
  try {
    data = copy ? await copy.json() : null;
  } catch {
    data = null;
  }
  const body =
    data && typeof data === 'object'
      ? (data as { conflictSource?: unknown; conflicts?: unknown })
      : {};
  return new TutoringSchedulingConflictError(
    base,
    readSchedulingConflicts(body.conflicts),
    body.conflictSource === 'submitted' ? 'submitted' : 'existing'
  );
}

export async function createTutoringSession(
  workspaceId: string,
  payload: CreateTutoringSessionPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  const response = await client.fetch(`${basePath(workspaceId)}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await parseTutoringWriteError(response);
  return (await response.json()) as {
    id: string | null;
    ids: string[];
    createdCount: number;
  };
}

export async function updateTutoringSession(
  workspaceId: string,
  sessionId: string,
  payload: UpdateTutoringSessionPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  const response = await client.fetch(
    `${basePath(workspaceId)}/sessions/${encodePathSegment(sessionId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) throw await parseTutoringWriteError(response);
  return (await response.json()) as { message: string };
}

export async function deleteTutoringSession(
  workspaceId: string,
  sessionId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ message: string }>(
    `${basePath(workspaceId)}/sessions/${encodePathSegment(sessionId)}`,
    { method: 'DELETE' }
  );
}

/** A completion succeeds even when its linked lesson notes were not stored. */
export interface TutoringCompletionResponse {
  message: string;
  warning?: 'LINKED_CONTENT_NOT_STORED';
}

export async function markTutoringSession(
  workspaceId: string,
  sessionId: string,
  attendanceStatus: TutoringAttendanceStatus,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<TutoringCompletionResponse>(
    `${basePath(workspaceId)}/sessions/${encodePathSegment(sessionId)}/mark`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attendanceStatus }),
    }
  );
}

/** Ends weak-support tutoring ("Thoát kèm") for a learner in one class. */
export async function endTutoringWeakSupport(
  workspaceId: string,
  payload: { groupId: string; studentUserId: string },
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ message: string; cleared: number }>(
    `${basePath(workspaceId)}/weak-support/end`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export async function generateTutoringMessagePreview(
  workspaceId: string,
  sessionId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{ preview: string }>(
    `${basePath(workspaceId)}/sessions/${encodePathSegment(sessionId)}/message-preview`,
    {
      method: 'POST',
    }
  );
}

export async function listTutoringQueue(
  workspaceId: string,
  params: InternalApiQuery & {
    page?: number;
    pageSize?: number;
    q?: string;
  } = {},
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<{
    data: TutoringQueueItem[];
    count: number;
    page: number;
    pageSize: number;
    summary: TutoringQueueSummary;
    totalPages: number;
  }>(`${basePath(workspaceId)}/queue`, {
    cache: 'no-store',
    query: params,
  });
}

export async function exportTutoringSessions(
  workspaceId: string,
  params: InternalApiQuery = {},
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(options);
  return client.json<
    | { mode: 'detailed'; data: TutoringDetailedExportRow[] }
    | { mode: 'payroll'; data: TutoringPayrollExportRow[] }
  >(`${basePath(workspaceId)}/export`, { cache: 'no-store', query: params });
}

export interface TutoringTeacher {
  id: string;
  full_name: string | null;
  display_name: string | null;
  /** TEACHER in a group the policy marks as a tutor group. */
  isTutor: boolean;
  /** TEACHER in any other group, so a person can be both. */
  isClassTeacher: boolean;
}

export async function listTutoringTeachers(
  workspaceId: string,
  params: InternalApiQuery & {
    page?: number;
    pageSize?: number;
    q?: string;
    tutorsOnly?: boolean;
  } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    data: TutoringTeacher[];
    count: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }>(`${basePath(workspaceId)}/teachers`, { cache: 'no-store', query: params });
}

export { calculateTutoringPayroll } from './tutoring-payroll';
export type TutoringPayrollReportRow = ReturnType<
  typeof import('./tutoring-payroll').calculateTutoringPayroll
>[number];
export async function getTutoringPayroll(
  workspaceId: string,
  params: InternalApiQuery,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    data: TutoringPayrollReportRow[];
  }>(`${basePath(workspaceId)}/payroll`, { cache: 'no-store', query: params });
}
