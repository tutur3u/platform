import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { parseHttpUrl } from '../../logic/shared/url';
import {
  formatImagePlaceholder,
  inspectOpenableLink,
  parseCommentBlocks,
  parseCommentInline,
  summarizeCommentExcerpt,
  type CommentBlock,
  type CommentInlineToken,
} from './taskCommentMarkdown';
import {
  TASK_LINK_KIND_ORDER,
  type TaskHistoryActionResult,
  type TaskHistoryFailureKind,
  type TaskHistoryPerson,
  type TaskLink,
  type TaskLinkKind,
  type TaskTimelineEvent,
} from './taskHistoryTypes';
import {
  areDescriptionsEqual,
  buildRevertFieldDiffs,
  computeChangedRevertFields,
  jsonValuesEqual,
  orderSelectedRevertFields,
  summarizeRichDescription,
} from './taskRevertLogic';

export {
  areDescriptionsEqual,
  buildRevertFieldDiffs,
  computeChangedRevertFields,
  formatImagePlaceholder,
  inspectOpenableLink,
  jsonValuesEqual,
  orderSelectedRevertFields,
  parseCommentBlocks,
  parseCommentInline,
  summarizeCommentExcerpt,
  summarizeRichDescription,
  type CommentBlock,
  type CommentInlineToken,
};

const RESTORABLE_EVENT_TYPES: ReadonlySet<string> = new Set([
  'task_created',
  'field_updated',
  'assignee_added',
  'assignee_removed',
  'label_added',
  'label_removed',
  'project_linked',
  'project_unlinked',
]);

const KNOWN_LINK_KINDS: ReadonlySet<string> = new Set(TASK_LINK_KIND_ORDER);

export const MAX_TASK_LINK_URL_LENGTH = 2048;

/**
 * Validates an https link against the server contract (https scheme, <= 2048
 * chars) and returns the same address the person typed with only the `https://`
 * scheme lowercased.
 */
export function normalizeHttpsTaskLinkUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_TASK_LINK_URL_LENGTH) {
    return null;
  }
  const parsed = parseHttpUrl(trimmed);
  if (parsed === null || parsed.scheme !== 'https') {
    return null;
  }
  return `https://${trimmed.slice('https://'.length)}`;
}

/**
 * Adding a linked resource requires an https address <= 2048 chars, matching
 * Flutter's `isHttpsLink` check and the links route contract.
 */
export function isValidHttpsTaskLink(rawUrl: string): boolean {
  return normalizeHttpsTaskLinkUrl(rawUrl) !== null;
}

export function normalizeTaskLinkKind(rawKind: string): TaskLinkKind {
  if (rawKind === 'pull_request') return 'pullRequest';
  if (rawKind === 'ci_run') return 'ciRun';
  if (KNOWN_LINK_KINDS.has(rawKind)) {
    return rawKind as TaskLinkKind;
  }
  return 'url';
}

export function isTaskLinkRemovable(link: TaskLink): boolean {
  return (
    !link.legacy && typeof link.id === 'string' && link.id.trim().length > 0
  );
}

/**
 * Link display label matching Flutter's `TaskLink.label`: title, else short
 * commit hash or `#externalId`, else address without scheme prefix.
 */
export function formatTaskLinkLabel(link: TaskLink): string {
  const title = link.title?.trim();
  if (title && title.length > 0) return title;
  const externalId = link.externalId?.trim();
  if (externalId && externalId.length > 0) {
    return normalizeTaskLinkKind(link.kind) === 'commit'
      ? externalId.slice(0, 7)
      : `#${externalId}`;
  }
  return link.url.replace(/^https?:\/\//i, '');
}

export interface TaskLinkGroup {
  readonly kind: TaskLinkKind;
  readonly links: readonly TaskLink[];
}

export function groupTaskLinksByKind(
  links: readonly TaskLink[]
): readonly TaskLinkGroup[] {
  const buckets = new Map<TaskLinkKind, TaskLink[]>();
  for (const kind of TASK_LINK_KIND_ORDER) {
    buckets.set(kind, []);
  }
  for (const link of links) {
    const kind = normalizeTaskLinkKind(link.kind);
    buckets.get(kind)?.push(link);
  }
  const groups: TaskLinkGroup[] = [];
  for (const kind of TASK_LINK_KIND_ORDER) {
    const items = buckets.get(kind);
    if (items && items.length > 0) {
      groups.push({ kind, links: items });
    }
  }
  return groups;
}

export function formatHistoryTimestamp(
  raw: string | null | undefined,
  locale: Locale
): string | null {
  const parsed = parseTimestamp(raw);
  if (parsed === null) return null;
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(parsed);
    } catch {
      // Fall through to deterministic ISO format if locale data is missing.
    }
  }
  return parsed.toISOString();
}

export function resolvePersonDisplayName(
  person: TaskHistoryPerson | null | undefined,
  externalName: string | null | undefined,
  unknownLabel: string
): string {
  const display = person?.displayName?.trim();
  if (display && display.length > 0) return display;
  const external = externalName?.trim();
  if (external && external.length > 0) return external;
  return unknownLabel;
}

export function failureMessageForKind(
  kind: TaskHistoryFailureKind,
  fallback: string,
  locale: Locale,
  invalidMessage?: string
): string {
  const m = getMessages(locale);
  switch (kind) {
    case 'offline':
      return m.taskCollabOffline;
    case 'forbidden':
      return m.taskCollabForbidden;
    case 'not_found':
      return m.taskCollabNotFound;
    case 'invalid':
      return invalidMessage ?? fallback;
    case 'other':
      return fallback;
  }
}

function isActionResult(value: unknown): value is TaskHistoryActionResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ok' in value &&
    typeof (value as { ok?: unknown }).ok === 'boolean'
  );
}

/**
 * Extracts a localized failure message from either a structured
 * `TaskHistoryActionResult` or a thrown error, returning `null` on success.
 */
export function resolveActionFailureMessage(
  resultOrError: unknown,
  isThrown: boolean,
  fallback: string,
  locale: Locale,
  invalidMessage?: string
): string | null {
  if (!isThrown) {
    if (!isActionResult(resultOrError) || resultOrError.ok) {
      return null;
    }
    if (resultOrError.message && resultOrError.message.trim().length > 0) {
      return resultOrError.message.trim();
    }
    return failureMessageForKind(
      resultOrError.reason,
      fallback,
      locale,
      invalidMessage
    );
  }

  if (typeof resultOrError === 'object' && resultOrError !== null) {
    const record = resultOrError as Record<string, unknown>;
    const reason =
      typeof record.reason === 'string'
        ? record.reason
        : typeof record.kind === 'string'
          ? record.kind
          : typeof record.code === 'string'
            ? record.code
            : null;
    if (
      reason === 'offline' ||
      reason === 'forbidden' ||
      reason === 'not_found' ||
      reason === 'invalid' ||
      reason === 'other'
    ) {
      return failureMessageForKind(reason, fallback, locale, invalidMessage);
    }
    const status =
      typeof record.status === 'number'
        ? record.status
        : typeof record.statusCode === 'number'
          ? record.statusCode
          : null;
    if (status === 401 || status === 403) {
      return failureMessageForKind('forbidden', fallback, locale);
    }
    if (status === 404) {
      return failureMessageForKind('not_found', fallback, locale);
    }
    if (status === 0) {
      return failureMessageForKind('offline', fallback, locale);
    }
  }

  if (
    resultOrError instanceof Error &&
    resultOrError.message.trim().length > 0
  ) {
    return resultOrError.message.trim();
  }
  return fallback;
}

export function isEventRestorable(event: TaskTimelineEvent): boolean {
  return RESTORABLE_EVENT_TYPES.has(event.type);
}

export function formatActivityVerb(
  event: TaskTimelineEvent,
  locale: Locale
): string {
  const m = getMessages(locale);
  if (event.type === 'field_updated') {
    return formatMessage(
      m.taskCollabFieldUpdated,
      { field: event.fieldName ?? 'other' },
      locale
    );
  }
  return formatMessage(m.taskCollabEvent, { type: event.type }, locale);
}

export function formatActivityDetail(
  event: TaskTimelineEvent,
  locale: Locale
): string | null {
  const commentBody = event.comment?.body.trim();
  if (commentBody && commentBody.length > 0) {
    return summarizeCommentExcerpt(commentBody, locale, 160);
  }
  if (
    event.type === 'link_added' ||
    event.type === 'link_removed' ||
    event.type === 'external_imported' ||
    event.type === 'external_event'
  ) {
    const metadata = event.metadata ?? {};
    const title =
      typeof metadata.title === 'string' ? metadata.title.trim() : '';
    if (title.length > 0) return title;
    const url = typeof metadata.url === 'string' ? metadata.url.trim() : '';
    if (url.length > 0) {
      const parsed = inspectOpenableLink(url);
      return parsed ? `${parsed.host} — ${parsed.href}` : url;
    }
    const source =
      typeof metadata.source === 'string' ? metadata.source.trim() : '';
    if (source.length > 0) return source;
  }
  return null;
}
