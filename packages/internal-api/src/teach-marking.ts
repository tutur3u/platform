import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  withTeachApiBaseUrl,
} from './client';

export interface TeachIndicator {
  created_at: string | null;
  factor: number;
  id: string;
  is_weighted: boolean;
  name: string;
  unit: string;
}

export interface TeachIndicatorValue {
  /** For staff only, until it is sent from the Parent Portal. */
  feedback: string | null;
  indicator_id: string;
  user_id: string;
  value: number | null;
}

/** A mark to save; an omitted field keeps what is saved. */
export type TeachIndicatorValueChange = Pick<
  TeachIndicatorValue,
  'indicator_id' | 'user_id'
> &
  Partial<Pick<TeachIndicatorValue, 'feedback' | 'value'>>;

export interface TeachGradebook {
  indicators: TeachIndicator[];
  permissions: { create: boolean; delete: boolean; update: boolean };
  /** Columns deleted in the last 30 days, newest first. */
  removed: { id: string; name: string; removed_at: string }[];
  values: TeachIndicatorValue[];
}

/** One thing to do for a post. A null `max_score` means it is only ticked. */
export interface TeachPostItem {
  description: string | null;
  id: string;
  max_score: number | null;
  title: string;
}

export interface TeachPost {
  mark_version: string;
  content: string | null;
  created_at: string;
  homework_content: TeachPostItem[];
  id: string;
  /** Current students who have a result. */
  marked: number;
  post_approval_status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'SKIPPED';
  title: string | null;
}

export interface TeachPostList {
  markingReady?: boolean;
  data: TeachPost[];
  nextCursor: string | null;
  permissions: { create: boolean; delete: boolean; update: boolean };
}

export interface TeachPostResult {
  mark_version: string | null;
  approval_status: TeachPost['post_approval_status'];
  homework_results: Record<
    string,
    { completed: boolean; score: number | null }
  >;
  is_completed: boolean;
  notes: string | null;
  user_id: string;
}

/**
 * A result to save. An omitted field, or an item left out of
 * `homework_results`, keeps what is saved.
 */
export type TeachPostResultChange = { version: string | null } & Pick<
  TeachPostResult,
  'user_id'
> &
  Partial<Pick<TeachPostResult, 'homework_results' | 'is_completed' | 'notes'>>;

export interface TeachPostDetail {
  permissions: { update: boolean };
  post: Omit<TeachPost, 'marked'>;
  results: TeachPostResult[];
}

export interface TeachPostPayload {
  content?: string | null;
  /** The post's single mark; null leaves the post without marks. */
  max_score?: number | null;
  title?: string;
}

function coursePath(workspaceId: string, courseId: string, rest: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/teach/courses/${encodePathSegment(courseId)}/${rest}`;
}

function send<T>(
  method: 'DELETE' | 'PATCH' | 'POST' | 'PUT',
  path: string,
  payload: unknown,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withTeachApiBaseUrl(options));
  return client.json<T>(path, {
    ...(payload === undefined
      ? {}
      : {
          body: JSON.stringify(payload),
          headers: { 'Content-Type': 'application/json' },
        }),
    cache: 'no-store',
    method,
  });
}

export function listWorkspaceCourseIndicators(
  workspaceId: string,
  courseId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withTeachApiBaseUrl(options));
  return client.json<TeachGradebook>(
    coursePath(workspaceId, courseId, 'indicators'),
    { cache: 'no-store' }
  );
}

export function createWorkspaceCourseIndicator(
  workspaceId: string,
  courseId: string,
  payload: {
    factor?: number;
    is_weighted?: boolean;
    name: string;
    unit?: string;
  },
  options?: InternalApiClientOptions
) {
  return send<TeachIndicator>(
    'POST',
    coursePath(workspaceId, courseId, 'indicators'),
    payload,
    options
  );
}

export function updateWorkspaceCourseIndicators(
  workspaceId: string,
  courseId: string,
  values: TeachIndicatorValueChange[],
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'PATCH',
    coursePath(workspaceId, courseId, 'indicators'),
    values,
    options
  );
}

export function updateWorkspaceCourseIndicator(
  workspaceId: string,
  courseId: string,
  indicatorId: string,
  payload: { name: string; unit: string },
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'PATCH',
    coursePath(
      workspaceId,
      courseId,
      `indicators/${encodePathSegment(indicatorId)}`
    ),
    payload,
    options
  );
}

/** Deletes a column with its marks. It can be restored for 30 days. */
export function deleteWorkspaceCourseIndicator(
  workspaceId: string,
  courseId: string,
  indicatorId: string,
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'DELETE',
    coursePath(
      workspaceId,
      courseId,
      `indicators/${encodePathSegment(indicatorId)}`
    ),
    undefined,
    options
  );
}

export function restoreWorkspaceCourseIndicator(
  workspaceId: string,
  courseId: string,
  indicatorId: string,
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'POST',
    coursePath(
      workspaceId,
      courseId,
      `indicators/${encodePathSegment(indicatorId)}/restore`
    ),
    undefined,
    options
  );
}

export function listWorkspaceCoursePosts(
  workspaceId: string,
  courseId: string,
  params: { cursor?: string; limit?: number } = {},
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withTeachApiBaseUrl(options));
  return client.json<TeachPostList>(
    coursePath(workspaceId, courseId, 'posts'),
    { cache: 'no-store', query: params }
  );
}

export function createWorkspaceCoursePost(
  workspaceId: string,
  courseId: string,
  payload: TeachPostPayload,
  options?: InternalApiClientOptions
) {
  return send<{ id: string }>(
    'POST',
    coursePath(workspaceId, courseId, 'posts'),
    payload,
    options
  );
}

export function getWorkspaceCoursePost(
  workspaceId: string,
  courseId: string,
  postId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withTeachApiBaseUrl(options));
  return client.json<TeachPostDetail>(
    coursePath(workspaceId, courseId, `posts/${encodePathSegment(postId)}`),
    { cache: 'no-store' }
  );
}

export function updateWorkspaceCoursePost(
  workspaceId: string,
  courseId: string,
  postId: string,
  payload: TeachPostPayload & { version: string },
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'PATCH',
    coursePath(workspaceId, courseId, `posts/${encodePathSegment(postId)}`),
    payload,
    options
  );
}

export function deleteWorkspaceCoursePost(
  workspaceId: string,
  courseId: string,
  postId: string,
  options?: InternalApiClientOptions
) {
  return send<{ message: string }>(
    'DELETE',
    coursePath(workspaceId, courseId, `posts/${encodePathSegment(postId)}`),
    undefined,
    options
  );
}

export function saveWorkspaceCoursePostResults(
  workspaceId: string,
  courseId: string,
  postId: string,
  results: TeachPostResultChange[],
  options?: InternalApiClientOptions
) {
  return send<{ message: string; versions: Record<string, string | null> }>(
    'PUT',
    coursePath(
      workspaceId,
      courseId,
      `posts/${encodePathSegment(postId)}/results`
    ),
    results,
    options
  );
}
