import type { TaskChanges, TaskDetail } from '../data/task-api';
import type { TipTapDocumentNode } from '../features/documents/editTypes';
import {
  isPlainTipTapDocument,
  plainTextToTipTapDoc,
  plainTipTapDocToPlainText,
} from '../features/notes/noteModel';
import type { TaskPriority } from '../features/tasks/types';
import { isRecord } from '../logic/shared/json';
import { type CalendarDate, formatDateKey } from '../logic/shared/zonedTime';

/** What the person typed. Days are days of the phone's own time zone. */
export interface TaskDraft {
  readonly title: string;
  /** Null when the description has formatting that plain text would lose. */
  readonly description: string | null;
  readonly boardId: string | null;
  readonly listId: string | null;
  readonly priority: TaskPriority;
  readonly dueDay: CalendarDate | null;
}

export type TaskField =
  | 'title'
  | 'description'
  | 'listId'
  | 'priority'
  | 'dueDay';

export const emptyDraft: TaskDraft = {
  title: '',
  description: '',
  boardId: null,
  listId: null,
  priority: null,
  dueDay: null,
};

const fields = [
  'title',
  'description',
  'listId',
  'priority',
  'dueDay',
] as const;

export const dayOf = (date: Date): CalendarDate => ({
  year: date.getFullYear(),
  month: date.getMonth() + 1,
  day: date.getDate(),
});
const startOf = ({ year, month, day }: CalendarDate) =>
  new Date(year, month - 1, day);
/** A due day ends with the last moment of that day, as in `apps/mobile`. */
const endOf = ({ year, month, day }: CalendarDate) =>
  new Date(year, month - 1, day, 23, 59, 59, 999);

export const dueDateOf = (draft: TaskDraft): string | null =>
  draft.dueDay && endOf(draft.dueDay).toISOString();

/** The editor's own format, so that no character is read as markup. */
export function storedDescription(text: string | null): string | null {
  const trimmed = text?.trim();
  return trimmed ? JSON.stringify(plainTextToTipTapDoc(trimmed)) : null;
}

/**
 * The web editor writes every attribute a paragraph can have, and null where it
 * is not set, as in `textAlign: null`. That is no formatting.
 */
function withoutUnsetAttributes(document: TipTapDocumentNode) {
  if (!Array.isArray(document.content)) return document;
  return {
    ...document,
    content: document.content.map((block) => {
      if (!isRecord(block) || !isRecord(block.attrs)) return block;
      const { attrs, ...rest } = block;
      return Object.values(attrs).every((value) => value === null)
        ? rest
        : block;
    }),
  } as TipTapDocumentNode;
}

/** Null for a description that is stored as plain text. */
export function storedDocument(
  stored: string | null
): TipTapDocumentNode | null {
  const text = stored?.trim() ?? '';
  if (!text.startsWith('{')) return null;
  try {
    const document = JSON.parse(text) as TipTapDocumentNode;
    return document?.type === 'doc' ? document : null;
  } catch {
    return null;
  }
}

/** Null when the stored description has more than plain text. */
function plainDescription(stored: string | null): string | null {
  const document = storedDocument(stored);
  if (!document) return stored?.trim() ?? '';
  const plain = withoutUnsetAttributes(document);
  return isPlainTipTapDocument(plain) ? plainTipTapDocToPlainText(plain) : null;
}

export const draftOf = (task: TaskDetail): TaskDraft => ({
  title: task.title,
  description: plainDescription(task.description),
  boardId: task.boardId,
  listId: task.listId,
  priority: task.priority,
  dueDay: task.endDate && dayOf(task.endDate),
});

/** The task as it would be with exactly what the draft says. */
export const withDraft = (task: TaskDetail, draft: TaskDraft): TaskDetail => ({
  ...task,
  title: draft.title,
  description: storedDescription(draft.description),
  listId: draft.listId,
  priority: draft.priority,
  endDate: draft.dueDay && endOf(draft.dueDay),
});

/** The task after the server made these changes. */
export const withChanges = (
  task: TaskDetail,
  changes: TaskChanges
): TaskDetail => ({
  ...task,
  ...(changes.name !== undefined && { title: changes.name }),
  ...(changes.description !== undefined && {
    description: changes.description,
  }),
  ...(changes.list_id !== undefined && { listId: changes.list_id }),
  ...(changes.priority !== undefined && { priority: changes.priority }),
  ...(changes.start_date !== undefined && {
    startDate:
      changes.start_date === null ? null : new Date(changes.start_date),
  }),
  ...(changes.end_date !== undefined && {
    endDate: changes.end_date === null ? null : new Date(changes.end_date),
  }),
});

function comparable(draft: TaskDraft, field: TaskField): string | null {
  const value = draft[field];
  if (value === null) return null;
  return typeof value === 'string' ? value.trim() : formatDateKey(value);
}

const same = (a: TaskDraft, b: TaskDraft, field: TaskField) =>
  comparable(a, field) === comparable(b, field);

export const isChanged = (from: TaskDraft, to: TaskDraft): boolean =>
  fields.some((field) => !same(from, to, field));

export interface Comparison {
  /** Only what the person changed and the server does not have yet. */
  readonly changes: TaskChanges;
  /** Fields the person changed that someone else changed as well. */
  readonly conflicts: readonly TaskField[];
  /** The typed description would remove formatting, so it is never sent. */
  readonly descriptionKept: boolean;
}

/**
 * Compares the draft with the task it started from (`base`) and the task as the
 * server has it (`now`).
 */
export function compare(
  base: TaskDetail,
  draft: TaskDraft,
  now: TaskDetail
): Comparison {
  const before = draftOf(base);
  const current = draftOf(now);
  const wanted = fields.filter(
    (field) => !same(draft, before, field) && !same(draft, current, field)
  );
  const descriptionKept =
    wanted.includes('description') && current.description === null;
  const due = wanted.includes('dueDay') ? dueChanges(draft, now) : {};
  const time = (date: Date | null) => date?.getTime();
  const conflicts = wanted.filter((field) => {
    if (field === 'dueDay') {
      return (
        time(base.endDate) !== time(now.endDate) ||
        ('start_date' in due && time(base.startDate) !== time(now.startDate))
      );
    }
    return !same(before, current, field);
  });
  return {
    conflicts,
    descriptionKept,
    changes: {
      ...(wanted.includes('title') && { name: draft.title.trim() }),
      ...(wanted.includes('description') &&
        !descriptionKept && {
          description: storedDescription(draft.description),
        }),
      ...(wanted.includes('listId') &&
        draft.listId && { list_id: draft.listId }),
      ...(wanted.includes('priority') && { priority: draft.priority }),
      ...due,
    },
  };
}

/** A task never starts after it is due: the start moves to the due day. */
function dueChanges(draft: TaskDraft, now: TaskDetail): TaskChanges {
  const { dueDay } = draft;
  const late = dueDay && now.startDate && now.startDate > endOf(dueDay);
  return {
    end_date: dueDateOf(draft),
    ...(late && { start_date: startOf(dueDay).toISOString() }),
  };
}

/**
 * `base` with every field that one of the changes in `sent` set to what the
 * server has `now`. Their answers were lost, so this is how they turn out to
 * have been made: the person's own change is then no one else's.
 */
export function withArrived(
  base: TaskDetail,
  sent: readonly TaskChanges[],
  now: TaskDetail
): TaskDetail {
  const before = draftOf(base);
  const current = draftOf(now);
  const arrived = (field: TaskField) =>
    sent.some((changes) => {
      const tried = draftOf(withChanges(base, changes));
      return !same(tried, before, field) && same(tried, current, field);
    });
  return {
    ...base,
    ...(arrived('title') && { title: now.title }),
    ...(arrived('description') && { description: now.description }),
    ...(arrived('listId') && { listId: now.listId }),
    ...(arrived('priority') && { priority: now.priority }),
    ...(arrived('dueDay') && {
      startDate: now.startDate,
      endDate: now.endDate,
    }),
  };
}

/** Keeps what the person changed and takes everything else from `now`. */
export function rebase(
  base: TaskDetail,
  draft: TaskDraft,
  now: TaskDetail
): TaskDraft {
  const before = draftOf(base);
  const current = draftOf(now);
  const pick = <K extends TaskField>(field: K): TaskDraft[K] =>
    same(draft, before, field) ? current[field] : draft[field];
  return {
    title: pick('title'),
    description: pick('description'),
    boardId: current.boardId,
    listId: pick('listId'),
    priority: pick('priority'),
    dueDay: pick('dueDay'),
  };
}
