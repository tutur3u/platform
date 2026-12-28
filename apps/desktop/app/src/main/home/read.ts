import { EVENT_COLOURS } from '../../shared/home.ts';
import { line } from '../profile/account.ts';

/** What main keeps of the account's answers. The ids never leave it. */
export type EventRow = {
  id: string;
  title: string;
  start: string;
  end: string;
  colour: string;
};
export type TaskRow = {
  id: string;
  name: string;
  due: string | null;
  board: { id: string; name: string };
  workspace: { id: string; name: string };
  /** Where the person put it on a board of their own. */
  own: { board: string; list: string | null } | null;
};
export type ChatRow = { id: string; title: string; at: string };
export type Found<Row> = { rows: Row[]; total: number };

export const MOST_TASKS = 7;
export const MOST_CHATS = 5;
/** Far more than a day has. */
const MOST_EVENTS = 100;
const TITLE = 200;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An answer without its fields is no answer, and never an empty list. */
function need<T>(value: T | null): T {
  if (value === null) throw new Error('Not the expected answer');
  return value;
}
const rowOf = (value: unknown): Row => need(isRow(value) ? value : null);
const listOf = (value: unknown): unknown[] =>
  need(Array.isArray(value) ? value : null);
/** Goes into an address later, so nothing else may stand in it. */
const idOf = (value: unknown): string =>
  need(typeof value === 'string' && UUID.test(value) ? value : null);
const timeOf = (value: unknown): string => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return need(Number.isNaN(at) ? null : new Date(at).toISOString());
};

/** The events of one day. Every field but these is left behind here. */
export function readEvents(answer: unknown): Found<EventRow> {
  const rows = listOf(rowOf(answer).data).map((raw): EventRow => {
    const event = rowOf(raw);
    const colour = String(event.color).toLowerCase();
    return {
      id: idOf(event.id),
      title: line(event.title, TITLE),
      start: timeOf(event.start_at),
      end: timeOf(event.end_at),
      colour: EVENT_COLOURS.some((one) => one === colour) ? colour : 'blue',
    };
  });
  rows.sort((a, b) => a.start.localeCompare(b.start));
  return { rows: rows.slice(0, MOST_EVENTS), total: rows.length };
}

function readTask(raw: unknown): TaskRow {
  const task = rowOf(raw);
  const board = rowOf(rowOf(task.list).board);
  const own = isRow(task.overrides) ? task.overrides : {};
  const { personal_board_id: ownBoard, personal_list_id: ownList } = own;
  return {
    id: idOf(task.id),
    name: line(task.name, TITLE),
    due: task.end_date == null ? null : timeOf(task.end_date),
    board: { id: idOf(board.id), name: line(board.name) },
    workspace: {
      id: idOf(board.ws_id),
      name: isRow(board.workspaces) ? line(board.workspaces.name) : '',
    },
    own: ownBoard
      ? { board: idOf(ownBoard), list: ownList ? idOf(ownList) : null }
      : null,
  };
}

/** A task of the short list, in the shape that the full one has. */
function asFull(raw: unknown): Row {
  const task = rowOf(raw);
  const { id, name, end_date, personal_board_id, personal_list_id } = task;
  const board = {
    ...{ id: task.board_id, name: task.board_name, ws_id: task.workspace_id },
    workspaces: { name: task.workspace_name },
  };
  const overrides = { personal_board_id, personal_list_id };
  return { id, name, end_date, list: { board }, overrides };
}

/**
 * The open tasks, late ones first, as the website lists them. `only`: the
 * workspace they have to belong to. Null for the personal one, which shows all
 * of the person's own.
 */
export function readTasks(
  answer: unknown,
  only: string | null
): Found<TaskRow> {
  const lists = rowOf(answer);
  // The website's short list, or the full one, which it may still send.
  const isShort = lists.tasks !== undefined;
  const all = isShort
    ? listOf(lists.tasks).map(asFull)
    : [lists.overdue, lists.today, lists.upcoming].flatMap(listOf);
  const total = lists.totalActiveTasks;
  if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0)
    throw new Error('Not the expected answer');
  const rows: TaskRow[] = [];
  let others = 0;
  for (const raw of all) {
    // Not read any further, whoever sent it.
    if (only && rowOf(rowOf(rowOf(raw).list).board).ws_id !== only) others += 1;
    else if (rows.length < MOST_TASKS) rows.push(readTask(raw));
  }
  return { rows, total: Math.max(rows.length, total - others) };
}

export function readChats(answer: unknown): Found<ChatRow> {
  const all = listOf(answer);
  const rows = all.slice(0, MOST_CHATS).map((raw): ChatRow => {
    const chat = rowOf(raw);
    return {
      id: idOf(chat.id),
      title: line(chat.title, TITLE),
      at: timeOf(chat.created_at),
    };
  });
  return { rows, total: all.length };
}
