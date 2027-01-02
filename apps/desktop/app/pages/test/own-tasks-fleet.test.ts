import { expect, test } from 'bun:test';
import type { List, TaskRow } from '../src/ui/routes/own-tasks/calls';
import { fleetOf, triage } from '../src/ui/routes/own-tasks/fleet';
import { sideOf } from '../src/ui/routes/own-tasks/side-list';

const lists: List[] = ['a', 'b'].map((id) => ({
  id, name: 'Working', status: 'active', colour: 'blue', open: 2,
  board: { id, name: 'Board ' + id },
}));
const task = (id: string, board = 'a', more = {}): TaskRow => ({
  id, list: board, name: 'Prepare report', priority: null,
  start: null, end: null, completed: null,
  fleet: fleetOf({ board, fleetCode: 'Q-7', ...more }),
});

test('only a personal workspace offers Fleet beside open tasks', () => {
  const t = ((key: string) => key) as never;
  const ids = (hasFleet: boolean) => sideOf({
    lists, at: 'open', hasFleet, isReadOnly: true,
  }, { t }).groups[0]?.rows.map(({ id }) => id);
  expect(ids(true)).toEqual(['open', 'fleet', 'done']);
  expect(ids(false)).toEqual(['open', 'done']);
});

test('triage uses board and task identity, retains unknowns and puts asks first', () => {
  const rows = [
    task('ordinary'), task('ordinary'),
    task('hold', 'a', { fleetBlocked: true }),
    task('ask', 'b', { fleetNeeds: true, fleetBlocked: true, fleetOwner: 'Editor' }),
    task('wrong', 'a', { board: 'b' }),
    task('outside', 'a', { fleetExternal: true }),
    { ...task('finished'), completed: 123 },
  ];
  const all = triage(rows, lists, '', '');
  expect(all.cards.map(({ task }) => task.id)).toEqual(['ask', 'hold', 'ordinary']);
  expect(all.unknown).toBe(2);
  expect(all.groups.get('needs')?.[0]?.fleet.blocked).toBe(true);
  expect(triage(rows, lists, 'a', 'editor').cards).toEqual([]);
  const found = triage(rows, lists, 'b', 'q-7 EDITOR rep').cards;
  expect(found.map(({ task }) => task.id)).toEqual(['ask']);
});

test('canonical review and CI states take precedence over the active list', () => {
  const result = triage([
    task('ci', 'a', { fleetState: 'waiting_ci' }),
    task('review', 'b', { fleetState: 'waiting_review' }),
  ], lists, '', '');
  expect(result.cards.map(({ group }) => group)).toEqual(['review', 'checks']);
});
