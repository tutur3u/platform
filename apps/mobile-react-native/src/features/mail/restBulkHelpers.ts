import { formatMessage, type Locale, type Messages } from '../../l10n';
import {
  addCalendarDays,
  formatDateKey,
  getZonedParts,
  parseDateKey,
  zonedDateTimeUtcMs,
} from '../../logic/shared/zonedTime';
import type { BannerTone } from '../../ui';
import {
  MAIL_SYSTEM_FOLDERS,
  type MailLabelRecord,
  type MailSystemFolderKey,
} from './organizeTypes';
import type {
  MailBulkAction,
  MailBulkExecutionSummary,
  MailBulkSelectPreset,
  MailBulkStepExecutor,
  MailBulkStepPayload,
  MailBulkTargetKind,
  MailLabelChange,
  MailLabelTarget,
  MailLabelTriState,
  MailSelectableItem,
  MailSidebarFolder,
  MailSidebarLabel,
  MailSidebarMailbox,
  MailSidebarMode,
} from './restTypes';

/** Exact Flutter `AppMasterDetailLayout.splitMinWidth` (`master_detail.dart:16`). */
export const MAIL_SPLIT_MIN_WIDTH = 720;

/** Exact Flutter sidebar widths (`mail_workspace_sidebar.dart:5-7`). */
export const MAIL_SIDEBAR_EXPANDED_WIDTH = 208;
export const MAIL_SIDEBAR_RAIL_WIDTH = 48;

/** Exact Flutter & server maximum IDs per bulk request (`mail_bulk.dart:14`). */
export const MAIL_BULK_MAX_CHUNK_SIZE = 100;

/** Maximum snooze horizon accepted by server (`schemas.ts:239`). */
export const MAIL_MAX_SNOOZE_DAYS = 365;

/**
 * Responsive wide-screen sidebar mode matching Flutter `_mailSidebarWidth`
 * (`mail_workspace_sidebar.dart:3-8`).
 */
export function resolveMailSidebarMode(bodyWidth: number): MailSidebarMode {
  if (!Number.isFinite(bodyWidth)) return 'hidden';
  if (bodyWidth >= MAIL_SPLIT_MIN_WIDTH + MAIL_SIDEBAR_EXPANDED_WIDTH + 1) {
    return 'expanded';
  }
  if (bodyWidth >= MAIL_SPLIT_MIN_WIDTH + MAIL_SIDEBAR_RAIL_WIDTH + 1) {
    return 'rail';
  }
  return 'hidden';
}

export function filterVisibleMailboxes(
  mailboxes: readonly MailSidebarMailbox[]
): MailSidebarMailbox[] {
  return mailboxes.filter((box) => box.canView !== false);
}

export function filterVisibleSystemFolders(
  mailbox: MailSidebarMailbox | null | undefined
): MailSystemFolderKey[] {
  if (!mailbox || mailbox.canView === false) return [];
  if (!mailbox.visibleSystemFolders) {
    return [...MAIL_SYSTEM_FOLDERS];
  }
  const allowed = new Set(mailbox.visibleSystemFolders);
  return MAIL_SYSTEM_FOLDERS.filter((key) => allowed.has(key));
}

export function filterVisibleCustomFolders(
  folders: readonly MailSidebarFolder[]
): MailSidebarFolder[] {
  return folders.filter(
    (folder) =>
      folder.kind !== 'system' &&
      folder.canView !== false &&
      folder.name.trim().length > 0
  );
}

export function filterVisibleLabels(
  labels: readonly MailSidebarLabel[]
): MailSidebarLabel[] {
  return labels.filter(
    (label) => label.canView !== false && label.name.trim().length > 0
  );
}

export function filterEditableCustomLabels(
  labels: readonly MailLabelRecord[]
): MailLabelRecord[] {
  return labels.filter(
    (label) => label.kind !== 'system' && label.name.trim().length > 0
  );
}

/**
 * Computes initial tri-state checkbox values for each custom label across one
 * or more target messages/threads.
 */
export function computeInitialLabelStates(
  labels: readonly MailLabelRecord[],
  targets: readonly MailLabelTarget[]
): Record<string, MailLabelTriState> {
  const result: Record<string, MailLabelTriState> = {};
  const total = targets.length;
  for (const label of labels) {
    if (total === 0) {
      result[label.id] = 'unchecked';
      continue;
    }
    let count = 0;
    for (const target of targets) {
      if (target.labelIds.includes(label.id)) {
        count += 1;
      }
    }
    if (count === 0) {
      result[label.id] = 'unchecked';
    } else if (count === total) {
      result[label.id] = 'checked';
    } else {
      result[label.id] = 'indeterminate';
    }
  }
  return result;
}

/**
 * Advances a tri-state label checkbox when tapped.
 * When the initial state is `'indeterminate'`, cycling goes:
 * `indeterminate -> checked -> unchecked -> indeterminate`.
 */
export function nextLabelTriState(
  current: MailLabelTriState,
  initial: MailLabelTriState
): MailLabelTriState {
  if (initial === 'indeterminate') {
    if (current === 'indeterminate') return 'checked';
    if (current === 'checked') return 'unchecked';
    return 'indeterminate';
  }
  return current === 'checked' ? 'unchecked' : 'checked';
}

/**
 * Produces exact `add_label` / `remove_label` mutations for changed labels only.
 * Any label remaining `'indeterminate'` (untouched half state) emits no action.
 */
export function computeLabelDiffChanges(
  labels: readonly MailLabelRecord[],
  initialStates: Readonly<Record<string, MailLabelTriState>>,
  currentStates: Readonly<Record<string, MailLabelTriState>>
): MailLabelChange[] {
  const changes: MailLabelChange[] = [];
  for (const label of labels) {
    const initial = initialStates[label.id] ?? 'unchecked';
    const current = currentStates[label.id] ?? initial;
    if (current === initial || current === 'indeterminate') {
      continue;
    }
    changes.push({
      action: current === 'checked' ? 'add_label' : 'remove_label',
      labelId: label.id,
    });
  }
  return changes;
}

export function isSelectableItemUnread(item: MailSelectableItem): boolean {
  return item.unread === true || (item.unreadCount ?? 0) > 0;
}

/**
 * Selects only from currently loaded items (`mail_workspace_toolbar.dart:23-29`).
 * Unloaded items are never included.
 */
export function selectLoadedByPreset(
  items: readonly MailSelectableItem[],
  preset: MailBulkSelectPreset
): string[] {
  const result: string[] = [];
  for (const item of items) {
    const id = item.id.trim();
    if (!id) continue;
    const unread = isSelectableItemUnread(item);
    const starred = item.starred === true;
    const matches =
      preset === 'all' ||
      (preset === 'unread' && unread) ||
      (preset === 'read' && !unread) ||
      (preset === 'starred' && starred) ||
      (preset === 'unstarred' && !starred);
    if (matches) {
      result.push(id);
    }
  }
  return result;
}

/**
 * Restricts selected IDs strictly to currently loaded items, preserving order
 * and removing duplicates or empty strings.
 */
export function intersectLoadedIds(
  selectedIds: readonly string[],
  loadedItems: readonly MailSelectableItem[]
): string[] {
  const loadedSet = new Set<string>();
  for (const item of loadedItems) {
    if (item.id.trim().length > 0) {
      loadedSet.add(item.id);
    }
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of selectedIds) {
    if (loadedSet.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

export function chunkBulkIds(
  ids: readonly string[],
  maxChunkSize: number = MAIL_BULK_MAX_CHUNK_SIZE
): string[][] {
  const size = Math.max(
    1,
    Math.min(MAIL_BULK_MAX_CHUNK_SIZE, Math.floor(maxChunkSize))
  );
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += size) {
    chunks.push(ids.slice(start, start + size));
  }
  return chunks;
}

/**
 * Builds an exact server bulk request payload (`mailThreadBulkPayloadSchema`
 * or `mailBulkPayloadSchema`) with no extra fields.
 */
export function buildBulkStepPayload(params: {
  action: MailBulkAction;
  targetKind: MailBulkTargetKind;
  ids: readonly string[];
  snoozedUntil?: string;
  labelId?: string;
}): MailBulkStepPayload {
  const payload: MailBulkStepPayload = {
    action: params.action,
    targetKind: params.targetKind,
    ...(params.targetKind === 'threads'
      ? { threadIds: [...params.ids] }
      : { messageIds: [...params.ids] }),
  };
  if (params.action === 'snooze' && params.snoozedUntil) {
    payload.snoozedUntil = params.snoozedUntil;
  }
  if (
    (params.action === 'add_label' || params.action === 'remove_label') &&
    params.labelId
  ) {
    payload.labelId = params.labelId;
  }
  return payload;
}

export interface MailBulkOutcomeNotice {
  tone: BannerTone;
  title: string;
}

export function formatBulkOutcomeNotice(
  summary: MailBulkExecutionSummary,
  m: Messages,
  locale: Locale
): MailBulkOutcomeNotice {
  if (summary.failedIds.length === 0) {
    return {
      tone: 'success',
      title: formatMessage(
        m.mailBulkCompleteCount,
        { count: summary.succeededCount },
        locale
      ),
    };
  }
  if (summary.succeededCount > 0) {
    return {
      tone: 'warning',
      title: formatMessage(
        m.mailBulkPartialResult,
        {
          succeeded: summary.succeededCount,
          total: summary.total,
          failed: summary.failedIds.length,
        },
        locale
      ),
    };
  }
  return {
    tone: 'error',
    title: formatMessage(
      m.mailBulkFailedResult,
      { total: summary.total, failed: summary.failedIds.length },
      locale
    ),
  };
}

export function selectionMatchesSnapshot(
  snapshot: readonly string[] | null,
  liveIds: readonly string[]
): boolean {
  if (
    !snapshot ||
    snapshot.length === 0 ||
    snapshot.length !== liveIds.length
  ) {
    return false;
  }
  const liveSet = new Set(liveIds);
  return snapshot.every((id) => liveSet.has(id));
}

export function formatTomorrowDateInZone(now: Date, timeZone: string): string {
  const today = getZonedParts(now, timeZone);
  return formatDateKey(addCalendarDays(today, 1));
}

export function isValidSnoozeDeadline(
  candidate: Date,
  now: Date = new Date()
): boolean {
  const ms = candidate.getTime();
  const nowMs = now.getTime();
  if (!Number.isFinite(ms)) return false;
  return ms > nowMs && ms <= nowMs + MAIL_MAX_SNOOZE_DAYS * 86_400_000;
}

/**
 * Parses and validates a custom `YYYY-MM-DD` and `HH:MM` snooze deadline in
 * `timeZone` (or runtime local time if omitted). Must be a real calendar date
 * strictly after `now` and within 365 days.
 */
export function parseCustomSnoozeDate(
  dateInput: string,
  timeInput: string,
  now: Date = new Date(),
  timeZone?: string
): Date | null {
  const parsedDate = parseDateKey(dateInput);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeInput.trim());
  if (!parsedDate || !timeMatch) return null;

  const { year, month, day } = parsedDate;
  const hour = Number.parseInt(timeMatch[1] ?? '', 10);
  const minute = Number.parseInt(timeMatch[2] ?? '', 10);
  if (hour > 23 || minute > 59) return null;

  let candidate: Date;
  if (timeZone) {
    const utcMs = zonedDateTimeUtcMs(
      year,
      month,
      day,
      hour,
      minute,
      0,
      timeZone,
      'next-valid'
    );
    candidate = new Date(utcMs);
  } else {
    candidate = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (
      candidate.getFullYear() !== year ||
      candidate.getMonth() !== month - 1 ||
      candidate.getDate() !== day ||
      candidate.getHours() !== hour ||
      candidate.getMinutes() !== minute
    ) {
      return null;
    }
  }

  return isValidSnoozeDeadline(candidate, now) ? candidate : null;
}

/**
 * Executes a bulk action in chunks of at most 100 IDs per step, stopping
 * immediately if `isCurrent()` becomes false, and reporting exact succeeded
 * count and failed IDs so failed items stay chosen.
 */
export async function executeBulkInChunks(params: {
  ids: readonly string[];
  action: MailBulkAction;
  targetKind: MailBulkTargetKind;
  snoozedUntil?: string;
  labelId?: string;
  chunkSize?: number;
  executeStep: MailBulkStepExecutor;
  isCurrent: () => boolean;
}): Promise<MailBulkExecutionSummary> {
  const chunks = chunkBulkIds(
    params.ids,
    params.chunkSize ?? MAIL_BULK_MAX_CHUNK_SIZE
  );
  let succeededCount = 0;
  const failedIds: string[] = [];

  for (const chunk of chunks) {
    if (!params.isCurrent()) {
      return {
        action: params.action,
        total: params.ids.length,
        succeededCount,
        failedIds,
        cancelled: true,
      };
    }

    const payload = buildBulkStepPayload({
      action: params.action,
      targetKind: params.targetKind,
      ids: chunk,
      snoozedUntil: params.snoozedUntil,
      labelId: params.labelId,
    });

    try {
      const stepResult = await params.executeStep(payload);
      if (!params.isCurrent()) {
        return {
          action: params.action,
          total: params.ids.length,
          succeededCount,
          failedIds,
          cancelled: true,
        };
      }
      if (stepResult && (stepResult.succeededIds || stepResult.failedIds)) {
        const chunkSet = new Set(chunk);
        const reportedFailed = new Set(
          (stepResult.failedIds ?? []).filter((id) => chunkSet.has(id))
        );
        const reportedSucceeded = stepResult.succeededIds
          ? new Set(
              stepResult.succeededIds.filter(
                (id) => chunkSet.has(id) && !reportedFailed.has(id)
              )
            )
          : new Set(chunk.filter((id) => !reportedFailed.has(id)));
        for (const id of chunk) {
          if (reportedSucceeded.has(id)) {
            succeededCount += 1;
          } else {
            failedIds.push(id);
          }
        }
      } else {
        succeededCount += chunk.length;
      }
    } catch {
      if (!params.isCurrent()) {
        return {
          action: params.action,
          total: params.ids.length,
          succeededCount,
          failedIds,
          cancelled: true,
        };
      }
      failedIds.push(...chunk);
    }
  }

  return {
    action: params.action,
    total: params.ids.length,
    succeededCount,
    failedIds,
    cancelled: false,
  };
}
