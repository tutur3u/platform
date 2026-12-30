import type { TaskComment } from '../features/boards/taskHistoryTypes';
import type { LinkedTask } from '../features/tasks/subtasks';
import {
  asNonEmptyTrimmedString,
  asUniqueIdList,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import { asPersonName } from '../logic/shared/personName';
import { readPriority } from './account-api';
import type { BoardTask, TaskDetail, TaskList } from './task-api';
import { TaskError } from './task-error';

export function rowsOf(body: JsonRecord, key: string): JsonRecord[] {
  const rows = body[key];
  if (!Array.isArray(rows) || !rows.every(isRecord)) {
    throw new TaskError('malformed');
  }
  return rows;
}

export function requiredId(value: unknown): string {
  const id = asNonEmptyTrimmedString(value);
  if (!id) throw new TaskError('malformed');
  return id;
}

export const linkedTask = (row: JsonRecord): LinkedTask => ({
  id: requiredId(row.id),
  name: typeof row.name === 'string' ? row.name : '',
  completed: row.completed === true,
  board_id: asNonEmptyTrimmedString(row.board_id),
  board_name: asNonEmptyTrimmedString(row.board_name),
  display_number:
    typeof row.display_number === 'number' ? row.display_number : null,
  ticket_prefix: asNonEmptyTrimmedString(row.ticket_prefix),
});

export const parseList = (row: JsonRecord): TaskList => ({
  id: requiredId(row.id),
  name: asNonEmptyTrimmedString(row.name) ?? '',
  status: asNonEmptyTrimmedString(row.status),
  color: asNonEmptyTrimmedString(row.color),
  position: readNumber(row.position),
  archived: row.archived === true,
});

export const parseBoardTask = (row: JsonRecord): BoardTask => ({
  id: requiredId(row.id),
  title: typeof row.name === 'string' ? row.name : '',
  priority: readPriority(row.priority),
  endDate: readDate(row.end_date),
  listId: asNonEmptyTrimmedString(row.list_id),
  sortKey: readNumber(row.sort_key),
  createdAt: readDate(row.created_at),
  completedAt: readDate(row.completed_at),
  closedAt: readDate(row.closed_at),
  ...parsePeopleAndLabels(row),
});

export function parseComment(row: JsonRecord): TaskComment {
  const author = isRecord(row.author) ? row.author : {};
  const authorId = asNonEmptyTrimmedString(author.id);
  return {
    id: requiredId(row.id),
    body: typeof row.body === 'string' ? row.body : '',
    author: authorId
      ? {
          id: authorId,
          displayName: asPersonName(author.display_name),
          avatarUrl: asNonEmptyTrimmedString(author.avatar_url),
        }
      : null,
    externalAuthor: asPersonName(row.external_author),
    createdAt: asNonEmptyTrimmedString(row.created_at),
    editedAt: asNonEmptyTrimmedString(row.edited_at),
  };
}

export function parseDetail(row: unknown, taskId: string): TaskDetail {
  if (!isRecord(row) || row.id !== taskId) throw new TaskError('malformed');
  const listStatus = asNonEmptyTrimmedString(row.list_status);
  return {
    id: taskId,
    title: typeof row.name === 'string' ? row.name : '',
    description:
      typeof row.description === 'string' && row.description
        ? row.description
        : null,
    priority: readPriority(row.priority),
    startDate: readDate(row.start_date),
    endDate: readDate(row.end_date),
    listId: asNonEmptyTrimmedString(row.list_id),
    listName: asNonEmptyTrimmedString(row.list_name),
    listStatus,
    boardId: asNonEmptyTrimmedString(row.board_id),
    boardName: asNonEmptyTrimmedString(row.board_name),
    assigneeIds: asUniqueIdList(row.assignee_ids),
    ...parsePeopleAndLabels(row),
    completed:
      listStatus === 'review' ||
      listStatus === 'done' ||
      listStatus === 'closed',
    deleted: Boolean(row.deleted_at),
  };
}

const parsePeopleAndLabels = (row: JsonRecord) => ({
  assignees: namedRows(row.assignees).map((person) => ({
    id: person.id,
    name: asPersonName(person.row.display_name) ?? '',
    avatarUrl: asNonEmptyTrimmedString(person.row.avatar_url),
  })),
  labels: namedRows(row.labels).map((label) => ({
    id: label.id,
    name: asNonEmptyTrimmedString(label.row.name) ?? '',
    color: asNonEmptyTrimmedString(label.row.color),
  })),
});

/** The rows with an ID. A deleted person or label leaves an empty one. */
function namedRows(value: unknown): { id: string; row: JsonRecord }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    const id = isRecord(row) && asNonEmptyTrimmedString(row.id);
    return id ? [{ id, row }] : [];
  });
}

const readNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function readDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new TaskError('malformed');
  return date;
}
