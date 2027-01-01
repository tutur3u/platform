import type { Fields } from '../../../../../src/shared/places/contract';
import type { List, TaskRow } from './calls';
import { PRIORITIES } from './rows';

const text = (value: unknown) => typeof value === 'string' ? value : '';

/** Keep the source board, even when the sidebar has only one board. */
export function fleetOf(fields: Fields) {
  if (fields.fleetExternal === true || !text(fields.board)) return undefined;
  return {
    board: text(fields.board),
    code: text(fields.fleetCode),
    owner: text(fields.fleetOwner),
    updated: typeof fields.fleetUpdated === 'number' ? fields.fleetUpdated : null,
    needs: typeof fields.fleetNeeds === 'boolean' ? fields.fleetNeeds : null,
    blocked: fields.fleetBlocked === true,
    state: text(fields.fleetState),
  };
}

export type Fleet = NonNullable<ReturnType<typeof fleetOf>>;
export const GROUPS = ['needs', 'blocked', 'review', 'checks', 'active', 'queued', 'other'] as const;
export type Group = (typeof GROUPS)[number];

function groupOf(fleet: Fleet, list: List): Group {
  if (fleet.needs === true) return 'needs';
  if (fleet.blocked) return 'blocked';
  switch (fleet.state || list.status) {
    case 'waiting_review':
    case 'review':
    case 'in_review':
      return 'review';
    case 'waiting_ci':
    case 'ci_running':
      return 'checks';
    case 'active':
    case 'running':
      return 'active';
    case 'not_started':
    case 'queued':
      return 'queued';
    default:
      return 'other';
  }
}

export type Card = { task: TaskRow; fleet: Fleet; list: List; group: Group };
const priority = ({ task }: Card) =>
  task.priority ? PRIORITIES.indexOf(task.priority) : PRIORITIES.length;
const due = ({ task }: Card) => task.end ?? Infinity;

/** Search and triage the open rows already in Tasks, without reading every task. */
export function triage(
  tasks: readonly TaskRow[],
  lists: readonly List[],
  board: string,
  search: string
) {
  const byId = new Map(lists.map((list) => [list.id, list]));
  const words = search.toLowerCase().trim().split(/\s+/);
  const cards: Card[] = [];
  const seen = new Set<string>();
  let unknown = 0;
  for (const task of tasks) {
    const { fleet } = task;
    const list = byId.get(task.list);
    if (!fleet || !list || task.completed !== null ||
        (list.board && list.board.id !== fleet.board) ||
        (board && board !== fleet.board) ||
        ['closed', 'done', 'documents'].includes(list.status)) continue;
    const id = `${fleet.board}/${task.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const line = [
      task.name, fleet.code, fleet.owner, list.name, list.board?.name,
    ].join(' ').toLowerCase();
    if (!words.every((word) => line.includes(word))) continue;
    if (fleet.needs === null) unknown++;
    cards.push({ task, list, fleet, group: groupOf(fleet, list) });
  }
  cards.sort((a, b) =>
    GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) ||
    priority(a) - priority(b) ||
    due(a) - due(b) ||
    (b.fleet.updated ?? 0) - (a.fleet.updated ?? 0) ||
    a.task.name.localeCompare(b.task.name) ||
    a.task.id.localeCompare(b.task.id)
  );
  return { cards, unknown, groups: Map.groupBy(cards, ({ group }) => group) };
}
