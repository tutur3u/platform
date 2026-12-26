import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { formatImagePlaceholder } from './taskCommentMarkdown';
import {
  TASK_REVERT_FIELD_ORDER,
  TASK_REVERT_FIELD_WIRE,
  type TaskRevertCurrentState,
  type TaskRevertField,
  type TaskRevertFieldDiff,
  type TaskSnapshot,
  type TaskSnapshotEntity,
} from './taskHistoryTypes';

function decodeDescriptionForCompare(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

export function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!jsonValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (
    typeof a === 'object' &&
    a !== null &&
    !Array.isArray(a) &&
    typeof b === 'object' &&
    b !== null &&
    !Array.isArray(b)
  ) {
    const aRec = a as Record<string, unknown>;
    const bRec = b as Record<string, unknown>;
    const aKeys = Object.keys(aRec);
    const bKeys = Object.keys(bRec);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(bRec, key)) return false;
      if (!jsonValuesEqual(aRec[key], bRec[key])) return false;
    }
    return true;
  }
  return false;
}

export function areDescriptionsEqual(
  snapshotDesc: unknown,
  currentDesc: unknown
): boolean {
  return jsonValuesEqual(
    decodeDescriptionForCompare(snapshotDesc),
    decodeDescriptionForCompare(currentDesc)
  );
}

const TRANSPARENT_CONTAINER_NODES: ReadonlySet<string> = new Set([
  'doc',
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'taskList',
  'taskItem',
  'codeBlock',
  'hardBreak',
]);

function collectRichTextParts(
  node: unknown,
  parts: string[],
  locale: Locale
): void {
  if (node === null || node === undefined) return;
  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (trimmed.length > 0) parts.push(trimmed);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectRichTextParts(item, parts, locale);
    }
    return;
  }
  if (typeof node !== 'object') return;

  const rec = node as Record<string, unknown>;
  const type = typeof rec.type === 'string' ? rec.type : '';
  const m = getMessages(locale);

  if (type === 'text' && typeof rec.text === 'string') {
    if (rec.text.trim().length > 0) parts.push(rec.text.trim());
    return;
  }
  if (type === 'image' || type === 'imageResize') {
    const attrs =
      typeof rec.attrs === 'object' && rec.attrs !== null
        ? (rec.attrs as Record<string, unknown>)
        : {};
    const alt = typeof attrs.alt === 'string' ? attrs.alt : '';
    parts.push(`[${formatImagePlaceholder(alt, locale)}]`);
    return;
  }
  if (type === 'table') {
    parts.push(`[${m.taskCollabUnsupportedTable}]`);
    return;
  }
  if (type === 'mention') {
    const attrs =
      typeof rec.attrs === 'object' && rec.attrs !== null
        ? (rec.attrs as Record<string, unknown>)
        : {};
    const label =
      typeof attrs.label === 'string'
        ? attrs.label
        : typeof attrs.displayName === 'string'
          ? attrs.displayName
          : '';
    if (label.trim().length > 0) {
      parts.push(`@${label.trim()}`);
    } else {
      parts.push(
        `[${formatMessage(m.taskCollabUnsupportedBlock, { kind: 'mention' }, locale)}]`
      );
    }
    return;
  }

  if (Array.isArray(rec.content)) {
    if (type.length > 0 && !TRANSPARENT_CONTAINER_NODES.has(type)) {
      parts.push(
        `[${formatMessage(m.taskCollabUnsupportedBlock, { kind: type }, locale)}]`
      );
    }
    for (const child of rec.content) {
      collectRichTextParts(child, parts, locale);
    }
    return;
  }

  if (type.length > 0 && !TRANSPARENT_CONTAINER_NODES.has(type)) {
    parts.push(
      `[${formatMessage(m.taskCollabUnsupportedBlock, { kind: type }, locale)}]`
    );
  }
}

/**
 * Summarizes a task description (plain text or TipTap JSON) for revert diffs,
 * naming images, tables, and unknown nodes rather than dropping them.
 */
export function summarizeRichDescription(
  value: unknown,
  locale: Locale,
  maxLength = 120
): string {
  const m = getMessages(locale);
  const decoded = decodeDescriptionForCompare(value);
  if (decoded === null) return m.taskCollabNone;

  if (typeof decoded === 'string') {
    const cleaned = decoded.replace(/\s+/g, ' ').trim();
    if (cleaned.length === 0) return m.taskCollabNone;
    return cleaned.length <= maxLength
      ? cleaned
      : `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
  }

  const parts: string[] = [];
  collectRichTextParts(decoded, parts, locale);
  const combined = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (combined.length === 0) return m.taskCollabContentChanged;
  return combined.length <= maxLength
    ? combined
    : `${combined.slice(0, maxLength - 1).trimEnd()}…`;
}

function sameEntityIds(
  a: readonly TaskSnapshotEntity[] | undefined,
  b: readonly TaskSnapshotEntity[] | undefined
): boolean {
  const setA = new Set((a ?? []).map((item) => item.id));
  const setB = new Set((b ?? []).map((item) => item.id));
  if (setA.size !== setB.size) return false;
  for (const id of setA) {
    if (!setB.has(id)) return false;
  }
  return true;
}

function sameInstant(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const dateA = parseTimestamp(a);
  const dateB = parseTimestamp(b);
  if (dateA === null && dateB === null) {
    return (a?.trim() ?? '') === (b?.trim() ?? '');
  }
  if (dateA === null || dateB === null) return false;
  return dateA.getTime() === dateB.getTime();
}

export function computeChangedRevertFields(
  snapshot: TaskSnapshot,
  current: TaskRevertCurrentState
): readonly TaskRevertField[] {
  const hasLoadedCompleted =
    current.completed !== undefined || current.completedAt !== undefined;
  const completedNow = Boolean(
    current.completed ??
    (current.completedAt !== null && current.completedAt !== undefined)
  );
  const snapshotCompleted = Boolean(snapshot.completed);
  const changed: TaskRevertField[] = [];

  if (
    current.name !== undefined &&
    (snapshot.name ?? '').trim() !== (current.name ?? '').trim()
  ) {
    changed.push('name');
  }
  if (
    current.description !== undefined &&
    !areDescriptionsEqual(snapshot.description, current.description)
  ) {
    changed.push('description');
  }
  if (
    current.priority !== undefined &&
    (snapshot.priority ?? '') !== (current.priority ?? '')
  ) {
    changed.push('priority');
  }
  if (
    current.startDate !== undefined &&
    !sameInstant(snapshot.startDate, current.startDate)
  ) {
    changed.push('startDate');
  }
  if (
    current.endDate !== undefined &&
    !sameInstant(snapshot.endDate, current.endDate)
  ) {
    changed.push('endDate');
  }
  if (
    current.estimationPoints !== undefined &&
    (snapshot.estimationPoints ?? null) !== current.estimationPoints
  ) {
    changed.push('estimationPoints');
  }
  if (
    current.listId !== undefined &&
    snapshot.listId !== null &&
    snapshot.listId !== undefined &&
    snapshot.listId !== current.listId
  ) {
    changed.push('listId');
  }
  if (hasLoadedCompleted && snapshotCompleted !== completedNow) {
    changed.push('completed');
  }
  if (
    current.assignees !== undefined &&
    !sameEntityIds(snapshot.assignees, current.assignees)
  ) {
    changed.push('assignees');
  }
  if (
    current.labels !== undefined &&
    !sameEntityIds(snapshot.labels, current.labels)
  ) {
    changed.push('labels');
  }
  if (
    current.projects !== undefined &&
    !sameEntityIds(snapshot.projects, current.projects)
  ) {
    changed.push('projects');
  }

  return changed;
}

function formatPriorityDisplay(
  priority: string | null | undefined,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (priority) {
    case 'critical':
      return m.tasksPriorityUrgent;
    case 'high':
      return m.tasksPriorityHigh;
    case 'normal':
      return m.tasksPriorityMedium;
    case 'low':
      return m.tasksPriorityLow;
    default:
      return m.tasksPriorityNone;
  }
}

function formatEntityNames(
  entities: readonly TaskSnapshotEntity[] | undefined,
  noneLabel: string
): string {
  const names = (entities ?? [])
    .map((entity) => entity.name?.trim() || entity.id.trim())
    .filter((name) => name.length > 0);
  return names.length === 0 ? noneLabel : names.join(', ');
}

function formatSnapshotTimestamp(
  raw: string | null | undefined,
  fallbackLabel: string | null | undefined,
  locale: Locale,
  noneLabel: string
): string {
  const parsed = parseTimestamp(raw);
  if (parsed !== null) {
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
        return parsed.toISOString();
      }
    }
    return parsed.toISOString();
  }
  const label = fallbackLabel?.trim();
  if (label && label.length > 0) return label;
  return noneLabel;
}

/**
 * Builds exact `fromValue -> toValue` diffs for every changed field between
 * the task's current state and a historical snapshot.
 */
export function buildRevertFieldDiffs(
  snapshot: TaskSnapshot,
  current: TaskRevertCurrentState,
  locale: Locale
): readonly TaskRevertFieldDiff[] {
  const m = getMessages(locale);
  const changed = computeChangedRevertFields(snapshot, current);
  const completedNow = Boolean(
    current.completed ??
    (current.completedAt !== null && current.completedAt !== undefined)
  );

  return changed.map((field) => {
    const label = formatMessage(m.taskCollabField, { field }, locale);
    let fromValue: string;
    let toValue: string;

    switch (field) {
      case 'name':
        fromValue = current.name?.trim() || m.taskCollabNone;
        toValue = snapshot.name?.trim() || m.taskCollabNone;
        break;
      case 'description': {
        const fromDesc = summarizeRichDescription(current.description, locale);
        const toDesc = summarizeRichDescription(snapshot.description, locale);
        fromValue = fromDesc;
        toValue =
          fromDesc === toDesc
            ? `${toDesc} (${m.taskCollabContentChanged})`
            : toDesc;
        break;
      }
      case 'priority':
        fromValue = formatPriorityDisplay(current.priority, locale);
        toValue = formatPriorityDisplay(snapshot.priority, locale);
        break;
      case 'startDate':
        fromValue = formatSnapshotTimestamp(
          current.startDate,
          current.startDateLabel,
          locale,
          m.taskCollabNone
        );
        toValue = formatSnapshotTimestamp(
          snapshot.startDate,
          null,
          locale,
          m.taskCollabNone
        );
        break;
      case 'endDate':
        fromValue = formatSnapshotTimestamp(
          current.endDate,
          current.endDateLabel,
          locale,
          m.taskCollabNone
        );
        toValue = formatSnapshotTimestamp(
          snapshot.endDate,
          null,
          locale,
          m.taskCollabNone
        );
        break;
      case 'estimationPoints':
        fromValue =
          current.estimationPoints !== null &&
          current.estimationPoints !== undefined
            ? String(current.estimationPoints)
            : m.taskCollabNone;
        toValue =
          snapshot.estimationPoints !== null &&
          snapshot.estimationPoints !== undefined
            ? String(snapshot.estimationPoints)
            : m.taskCollabNone;
        break;
      case 'listId':
        fromValue =
          current.listName?.trim() ||
          current.listId?.trim() ||
          m.taskCollabNone;
        toValue =
          snapshot.listName?.trim() ||
          snapshot.listId?.trim() ||
          m.taskCollabNone;
        break;
      case 'completed':
        fromValue = completedNow
          ? m.taskCollabCompleted
          : m.taskCollabIncomplete;
        toValue = snapshot.completed
          ? m.taskCollabCompleted
          : m.taskCollabIncomplete;
        break;
      case 'assignees':
        fromValue = formatEntityNames(current.assignees, m.taskCollabNone);
        toValue = formatEntityNames(snapshot.assignees, m.taskCollabNone);
        break;
      case 'labels':
        fromValue = formatEntityNames(current.labels, m.taskCollabNone);
        toValue = formatEntityNames(snapshot.labels, m.taskCollabNone);
        break;
      case 'projects':
        fromValue = formatEntityNames(current.projects, m.taskCollabNone);
        toValue = formatEntityNames(snapshot.projects, m.taskCollabNone);
        break;
    }

    return {
      field,
      wireField: TASK_REVERT_FIELD_WIRE[field],
      label,
      fromValue,
      toValue,
    };
  });
}

export function orderSelectedRevertFields(
  selected: ReadonlySet<TaskRevertField>
): readonly TaskRevertField[] {
  return TASK_REVERT_FIELD_ORDER.filter((field) => selected.has(field));
}
