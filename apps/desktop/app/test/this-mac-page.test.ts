import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import type { EventRow, TaskRow } from '../src/page/api.ts';
import { eventPanel, newDraft, taskPanel } from '../src/page/panel.ts';
import { app, page, put } from './fake-page.ts';

const kept = { created_at: 1, changed_at: 1, deleted_at: null };
const rice = {
  ...kept,
  id: 'rice',
  name: 'Rice',
  description: '',
  list: null,
  priority: null,
  start: null,
  end: null,
  completed: null,
  position: 1,
} as unknown as TaskRow;
const host = {
  page,
  saved() {},
  close() {},
  deleted() {},
  drafted() {},
  cancelled() {},
  added() {},
};
/** The fields of each change that the page asked for since the last look. */
const changes = () =>
  app.asked
    .splice(0)
    .filter(({ name }) => name === 'change')
    .map(({ value }) => value.fields);

test('an entry that closes tries again to save what failed before', async () => {
  const at = new Date(2026, 11, 30, 9);
  const dentist = { ...kept, ...newDraft(at), id: 'dentist' };
  for (const panel of [
    taskPanel(host, { ...rice }, []),
    eventPanel(host, dentist as unknown as EventRow, dentist),
  ]) {
    const root = put(panel.root);
    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Two kilos');
    // Nobody has seen yet that it failed, so the entry stays open.
    assert.equal(await panel.leave(), false);
    changes();
    app.answer = { ok: true, value: null };
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Two kilos' }]);

    app.answer = { ok: false, why: 'disk-full' };
    root.find('id', 'text').write('Three kilos');
    await tick();
    changes();
    // The message was there before, so the person may go.
    assert.equal(await panel.leave(), true);
    assert.deepEqual(changes(), [{ description: 'Three kilos' }]);
  }
});
