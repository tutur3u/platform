import { expect, test } from 'bun:test';
import type { OwnAnswer } from '../../src/shared/own-calls';
import type { Change, Place } from '../../src/shared/places/contract';
import { modesIn } from '../../src/shared/places/modes';
import { WORKSPACE_PAGES } from '../src/ui/places/pages';
import {
  askAgain,
  placeHere,
  workspaceSource,
  workspacesOf,
} from '../src/ui/places/workspace-source';

const PLACE: Place = { word: 'w', is: 'workspace', name: 'Team' };
const CHANGE: Change = { do: 'add', kind: 'task', fields: { name: 'One' } };
const answers = (answer: OwnAnswer) => {
  const asked: [string, unknown][] = [];
  const call = async (name: string, value: unknown) => {
    asked.push([name, value]);
    return answer;
  };
  return { asked, call, source: workspaceSource('tasks', PLACE, call) };
};

test('a page asks only for its own app, and names its place', async () => {
  const { asked, source } = answers({ ok: true, value: { is: 'gone' } });
  await source.state();
  await source.list('boards');
  await source.read('task', 'x');
  await source.save(CHANGE);
  await source.tryAgain();
  expect(asked).toEqual([
    ['at.tasks.state', { place: 'w' }],
    ['at.tasks.list', { place: 'w', name: 'boards', given: {} }],
    ['at.tasks.read', { place: 'w', kind: 'task', id: 'x' }],
    ['at.tasks.save', { place: 'w', change: CHANGE }],
    ['at.tasks.tryAgain', {}],
  ]);
});

test('"Open again" first allows a new try, and then looks', async () => {
  const { asked, call } = answers({ ok: true, value: null });
  await askAgain('tasks', call, () => asked.push(['look', null]));
  expect(asked).toEqual([
    ['at.tasks.tryAgain', {}],
    ['look', null],
  ]);
  // Nobody has clicked, as far as the window knows: it still looks.
  const no = answers({ ok: false, why: 'not-allowed' });
  await askAgain('tasks', no.call, () => no.asked.push(['look', null]));
  expect(no.asked).toHaveLength(2);
});

test('no answer is neither an empty list nor a failed change', async () => {
  const lost = answers({ ok: false, why: 'unknown' });
  expect(await lost.source.save(CHANGE)).toEqual({ is: 'unknown', now: null });
  const closed = { is: 'closed', why: 'failed' } as const;
  expect(await lost.source.list('boards')).toEqual(closed);
  expect(await workspacesOf('tasks', lost.call)).toEqual(closed);
  expect(await placeHere('tasks', lost.call)).toEqual(closed);
  const wrong = answers({ ok: false, why: 'not-allowed', field: 'name' });
  expect(await wrong.source.save(CHANGE)).toEqual({
    is: 'not-saved',
    why: 'not-valid',
    field: 'name',
  });
});

test('an app that opens in a workspace has a page for it', () => {
  // In a test the version is another one, where every app is off.
  for (const [app, mode] of Object.entries(modesIn('dev')))
    if (mode !== 'off') expect(Object.keys(WORKSPACE_PAGES)).toContain(app);
});
