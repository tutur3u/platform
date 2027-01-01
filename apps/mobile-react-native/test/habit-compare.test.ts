// Comparing what the phone kept with what another device logged. It reads, and
// only the answer of the person writes.
// Synthetic fixtures only. No real people or habits.
import { phone, reset, server, start, stored, TODAY } from './habit-phone';

beforeEach(reset);

const theirs = { occurred_at: '2026-06-10T04:00:00Z' };

/** The phone kept 4 for a day that another device filled with 3. */
async function stopped() {
  const first = await start();
  let isFilled = false;
  server.rule = ({ path }, next) => {
    if (path.endsWith('/if-absent') && !isFilled) {
      isFilled = true;
      server.entry('mood', TODAY, 3, theirs);
    }
    return next();
  };
  await first.mood(4);
  expect(stored('mood')).toEqual([[TODAY, 3]]);
  first.close();
  server.rule = null;
  const app = await start();
  const [entry] = app.state().waiting;
  expect(entry).toMatchObject({
    stopped: 'changed',
    content: { values: { rating: 4 } },
  });
  const key = entry?.key ?? '';
  const writes = server.writes.length;
  return {
    app,
    key,
    sent: () => server.writes.slice(writes),
    /** Opens the comparison, and returns its form. */
    compare: async () => {
      app.habits.reviewWaiting(key);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const { form } = app.state();
      if (!form) throw new Error('no comparison');
      return form;
    },
  };
}

test('sends nothing before the person decides', async () => {
  const { app, key, sent, compare } = await stopped();
  const form = await compare();
  expect(form.getSnapshot().conflict).toMatchObject({
    kind: 'changed',
    theirs: { values: { rating: 3 } },
  });
  app.habits.closeForm();
  await app.habits.refresh();
  expect(sent()).toEqual([]);
  expect(stored('mood')).toEqual([[TODAY, 3]]);
  expect(app.state().waiting).toMatchObject([{ key, stopped: 'changed' }]);
});

test('asks before it logs when the other entry was deleted', async () => {
  const { app, key, sent, compare } = await stopped();
  server.entries = [];
  const form = await compare();
  expect(form.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  expect(sent()).toEqual([]);
  expect(stored('mood')).toEqual([]);

  app.habits.closeForm();
  await app.habits.refresh();
  expect(sent()).toEqual([]);
  expect(app.state().waiting).toMatchObject([{ key, stopped: 'changed' }]);

  expect(await (await compare()).replaceTheirs()).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
  app.habits.closeForm();
  await app.habits.refresh();
  expect(app.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});

test('asks again when the other entry was deleted after it was shown', async () => {
  const { compare } = await stopped();
  const form = await compare();
  server.entries = [];
  expect(await form.replaceTheirs()).toBe('conflict');
  expect(form.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  expect(stored('mood')).toEqual([]);
  expect(await form.replaceTheirs()).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
});

test('asks again when the day was filled after it was shown as empty', async () => {
  const { compare } = await stopped();
  server.entries = [];
  const form = await compare();
  server.entry('mood', TODAY, 1, theirs);
  expect(await form.replaceTheirs()).toBe('conflict');
  expect(form.getSnapshot().conflict).toMatchObject({
    kind: 'changed',
    theirs: { values: { rating: 1 } },
  });
  expect(stored('mood')).toEqual([[TODAY, 1]]);
});

test('shows the same mood from another device without sending', async () => {
  const { sent, compare } = await stopped();
  server.elsewhere({ values: { rating: 4 }, primary_value: 4 });
  const form = await compare();
  expect(form.getSnapshot().conflict).toMatchObject({
    kind: 'changed',
    theirs: { values: { rating: 4 } },
  });
  expect(sent()).toEqual([]);
  expect(await form.replaceTheirs()).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
});

/** The other entry goes right after the server blocked the first key. */
function deleteAfterSettling() {
  server.rule = ({ path }, next) => {
    const answer = next();
    if (path.endsWith('/settle')) server.entries = [];
    return answer;
  };
}

test('waits for an answer when the other entry goes while it is replaced', async () => {
  const { app, compare } = await stopped();
  const form = await compare();
  deleteAfterSettling();
  expect(await form.replaceTheirs()).toBe('conflict');
  expect(form.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  server.rule = null;

  // Neither a round nor a restart takes the first answer for this question.
  await app.habits.refresh();
  expect(stored('mood')).toEqual([]);
  expect(app.state().waiting).toMatchObject([{ stopped: 'changed' }]);
  app.close();
  const next = await start();
  await next.habits.refresh();
  expect(stored('mood')).toEqual([]);
  const [entry] = next.state().waiting;
  expect(next.state().waiting).toHaveLength(1);
  expect(entry).toMatchObject({
    stopped: 'changed',
    content: { values: { rating: 4 } },
  });

  next.habits.reviewWaiting(entry?.key ?? '');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const again = next.state().form;
  expect(again?.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  expect(await again?.replaceTheirs()).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
  next.habits.closeForm();
  await next.habits.refresh();
  expect(phone.value).toBeNull();
});

test('adds it from the same question', async () => {
  const { app, compare } = await stopped();
  const form = await compare();
  deleteAfterSettling();
  expect(await form.replaceTheirs()).toBe('conflict');
  server.rule = null;
  expect(await form.replaceTheirs()).toBe('saved');
  expect(stored('mood')).toEqual([[TODAY, 4]]);
  app.habits.closeForm();
  await app.habits.refresh();
  expect(app.state().waiting).toEqual([]);
  expect(phone.value).toBeNull();
});

test('a typed entry waits as well when the other one goes meanwhile', async () => {
  const app = await start();
  app.habits.openForm('mood', null, TODAY);
  const { form } = app.state();
  if (!form) throw new Error('no form');
  await form.load();
  let isFilled = false;
  server.rule = ({ path }, next) => {
    if (path.endsWith('/if-absent') && !isFilled) {
      isFilled = true;
      server.entry('mood', TODAY, 3, theirs);
    }
    return next();
  };
  const typed = {
    entryDate: TODAY,
    values: { rating: 1 },
    note: 'Typed',
    tags: [],
  };
  expect(await form.save(typed)).toBe('conflict');
  deleteAfterSettling();
  expect(await form.replaceTheirs()).toBe('conflict');
  expect(form.getSnapshot().conflict).toEqual({
    kind: 'missing',
    theirs: null,
  });
  server.rule = null;
  await app.habits.refresh();
  expect(stored('mood')).toEqual([]);
  app.close();
  const next = await start();
  expect(stored('mood')).toEqual([]);
  expect(next.state().waiting).toMatchObject([
    { stopped: 'changed', content: { note: 'Typed' } },
  ]);
});

test('a phone that cannot keep what was typed says so', async () => {
  const app = await start();
  app.habits.openForm('mood', null, TODAY);
  const { form } = app.state();
  if (!form) throw new Error('no form');
  await form.load();
  server.entry('mood', TODAY, 3, theirs);
  const typed = {
    entryDate: TODAY,
    values: { rating: 1 },
    note: 'Typed',
    tags: [],
  };
  phone.broken = true;
  expect(await form.save(typed)).toBe('conflict');
  expect(form.getSnapshot()).toMatchObject({
    failure: 'notKept',
    conflict: { kind: 'changed' },
  });
  expect(phone.value).toBeNull();

  form.keepEditing();
  phone.broken = false;
  expect(await form.save(typed)).toBe('conflict');
  expect(form.getSnapshot().failure).toBeNull();
  app.close();
  const next = await start();
  expect(stored('mood')).toEqual([[TODAY, 3]]);
  expect(next.state().waiting).toMatchObject([
    { stopped: 'changed', content: { note: 'Typed' } },
  ]);
});
