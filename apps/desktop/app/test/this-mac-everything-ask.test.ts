import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type Count,
  type Part,
  PARTS,
} from '../src/main/this-mac/everything.ts';
import { askForEverything } from '../src/main/this-mac/everything-ask.ts';
import { everythingWords } from '../src/main/this-mac/everything-text.ts';
import { NotAllDeleted } from '../src/main/this-mac/places.ts';

const known = (entries: number, trash = 0): Count => ({
  ...{ is: 'known', entries, trash },
});

/** The app with a planner and a Drive. `answers` are the person's, in order. */
function anApp(answers: boolean[]) {
  const did: string[] = [];
  const said: string[] = [];
  const held = { planners: known(1_200, 3), drive: known(2) };
  const app = { isKept: true, isOpen: true, during: () => {} };
  const part = (id: 'planners' | 'drive'): Part => ({
    id,
    count: async () => held[id],
    async deleteAll() {
      did.push(`delete ${id}`);
      held[id] = { is: 'nothing' };
    },
  });
  const parts = [part('planners'), part('drive')];
  const run = () =>
    askForEverything({
      ...{ parts, language: 'en' as const },
      boxes: {
        async sure(title, detail) {
          said.push(`${title}\n${detail}`);
          app.during();
          return answers.shift() ?? false;
        },
        async tell(title, detail = '') {
          said.push(`${title}\n${detail}`);
        },
      },
      async kept() {
        did.push('save');
        return app.isKept;
      },
      async closed(change) {
        did.push('close');
        const done = await change();
        did.push('open');
        return done;
      },
      mayDelete: () => app.isOpen,
    });
  return { app, did, held, parts, run, said };
}

test('two times yes deletes all, after the pages have saved and closed', async () => {
  const { did, run, said } = anApp([true, true]);
  assert.equal(await run(), true);
  assert.deepEqual(did, [
    ...['save', 'save', 'close'],
    ...['delete planners', 'delete drive', 'open'],
  ]);
  assert.match(said[0] ?? '', /Planners: 1,200, in the trash: 3\nDrive: 2,/);
  assert.match(said[0] ?? '', /stay: your chats with Mira/);
  assert.match(said.at(-1) ?? '', /^All entries on this Mac are deleted\n$/);
});

test('one no, or something that is not saved, deletes nothing', async () => {
  for (const answers of [[false], [true, false]]) {
    const { did, run } = anApp(answers);
    assert.equal(await run(), false);
    assert.deepEqual(did, ['save']);
  }
  const first = anApp([true, true]);
  first.app.isKept = false;
  assert.equal(await first.run(), false);
  assert.deepEqual(first.said, []);
  // It was saved before the question, and no longer after it.
  const later = anApp([true, true]);
  later.app.during = () => {
    later.app.isKept = false;
  };
  assert.equal(await later.run(), false);
  assert.deepEqual(later.did, ['save', 'save']);
});

test('what was added during the questions is asked about first', async () => {
  const { app, did, held, run, said } = anApp([true, true, false]);
  app.during = () => {
    held.drive = known(3);
  };
  assert.equal(await run(), false);
  assert.ok(!did.some((what) => what.startsWith('delete')));
  assert.match(said.at(-1) ?? '', /added since.*Drive: 3,/s);
});

test('without entries it still offers to delete what is left of them', async () => {
  for (const answer of [false, true]) {
    const { did, held, run, said } = anApp([answer]);
    held.planners = { is: 'nothing' };
    held.drive = { is: 'nothing' };
    assert.equal(await run(), answer);
    assert.match(said[0] ?? '', /^There are no entries on this Mac\nCopies/);
    assert.equal(did.includes('delete drive'), answer);
    assert.equal(said.length, answer ? 2 : 1);
    if (answer) assert.equal(said[1], 'Leftover files are deleted\n');
  }
});

test('habits have no trash, and the ones of an account are named', () => {
  const count = { is: 'known' as const, entries: 7 };
  const lines = [{ id: 'habits' as const, count }];
  const { detail } = everythingWords('en').question(lines, false);
  assert.match(detail, /\nHabits: 7\n/);
  assert.match(detail, /while signed in\. They aren’t saved in your account/);
  assert.match(detail, /settings and Home layout/);
});

test('what stays or goes later is named', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { parts, run, said } = anApp([true, true]);
  const [planners, drive] = parts;
  assert.ok(planners && drive);
  planners.deleteAll = () => Promise.reject(new Error('EPERM'));
  drive.deleteAll = () => Promise.reject(new NotAllDeleted('Files are left'));
  assert.equal(await run(), true);
  const end = said.at(-1) ?? '';
  assert.match(end, /^Not everything is deleted\n/);
  assert.match(end, /there now:\nPlanners: 1,200, in the trash: 3\nRestart/);
  assert.match(end, /aren’t completely deleted yet: Drive\./);

  const locked = anApp([true, true]);
  locked.app.isOpen = false;
  // Nobody can be sure, so what shows entries looks again.
  assert.equal(await locked.run(), true);
  assert.match(locked.said.at(-1) ?? '', /Planners: 1,200.*\nDrive: 2,/);
});

test('both languages name every part, and an unknown number is no zero', () => {
  for (const language of ['en', 'vi'] as const) {
    const t = everythingWords(language);
    const lines = PARTS.map((id) => ({
      id,
      count: { is: 'unknown' as const },
    }));
    const { detail } = t.question(lines, false);
    const shown = detail.split('\n\n')[0]?.split('\n').slice(1) ?? [];
    assert.equal(new Set(shown).size, PARTS.length);
    assert.doesNotMatch(shown.join(), /\d|undefined/);
  }
});
