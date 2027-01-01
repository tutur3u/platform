import assert from 'node:assert/strict';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { tasks } from '../src/main/places/apps/tasks.ts';
import type { Online } from '../src/main/places/online.ts';
import { placesTable } from '../src/main/places/table.ts';

const FAILED = { ok: false, why: 'failed' };
const change = { do: 'add', kind: 'task', fields: { name: 'Rice' } };

/** The calls of Tasks, and a website that answers when the test says so. */
function waiting() {
  const answer = Promise.withResolvers<unknown>();
  let asked = 0;
  let maySend: (() => boolean) | undefined;
  const online = {
    places() {
      asked += 1;
      return answer.promise;
    },
    save(...[, , , isCurrent]: Parameters<Online['save']>) {
      asked += 1;
      maySend = isCurrent;
      return answer.promise;
    },
  } as unknown as Online;
  const { run } = placesTable(online, [tasks], () => false);
  const state = { isCurrent: true };
  const page = {} as Parameters<typeof run>[3];
  const call = async (name: string, value: object) =>
    run(`at.tasks.${name}`, value, () => state.isCurrent, page);
  return {
    ...{ answer, call, state },
    asked: () => asked,
    maySend: () => maySend?.(),
  };
}

test('an answer never reaches the page once the app was locked', async (t) => {
  t.after(() => setLocked(false));
  const { answer, call } = waiting();
  const places = call('places', {});
  setLocked(true);
  // Open again, but perhaps by somebody else.
  setLocked(false);
  answer.resolve({ is: 'here', value: ['Private'] });
  assert.deepEqual(await places, FAILED);
});

test('a lock stops a save before it is sent, and leaves it unclear after that', async (t) => {
  t.after(() => setLocked(false));
  const { answer, call, maySend } = waiting();
  const saving = call('save', { place: 'team', change });
  assert.equal(maySend(), true);
  setLocked(true);
  setLocked(false);
  assert.equal(maySend(), false);
  answer.resolve({ is: 'saved', row: null });
  assert.deepEqual(await saving, { ok: false, why: 'unknown' });
});

test('a page that is gone asks nothing and learns nothing', async () => {
  const { answer, asked, call, state } = waiting();
  const places = call('places', {});
  state.isCurrent = false;
  answer.resolve({ is: 'here', value: ['Private'] });
  assert.deepEqual(await places, FAILED);
  assert.deepEqual(await call('places', {}), FAILED);
  assert.equal(asked(), 1);
});
