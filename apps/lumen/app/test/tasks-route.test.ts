import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { compare, due, localDay, move, stage, stages } from '../src/ui/routes/tasks/model';
import { memoryKeychain, temporaryHome } from './helpers';

test('legacy completion wins and moving a task reopens it without losing other fields', () => {
  const original = { done: true, status: 'todo', extra: 'keep', details: 'Notes' };
  expect(stage(original)).toBe('done');
  expect(stage({})).toBe('todo');
  expect(move(original, 'in_progress')).toEqual({ ...original, status: 'in_progress', done: false });
  expect(original.done).toBe(true);
  expect(move({}, 'done').done).toBe(true);
});

test('priority first, earliest due first, missing dates last and local overdue labels only on open tasks', () => {
  const today = localDay(new Date(2026, 0, 3, 0, 1));
  expect(today).toBe('2026-01-03');
  const early = { priority: 'medium', due_date: '2026-01-02' };
  const now = { priority: 'medium', due_date: today };
  const high = { priority: 'high' };
  const missing = { priority: 'medium' };
  expect([missing, now, high, early].sort(compare)).toEqual([high, early, now, missing]);
  expect(due(early, today)).toBe('late');
  expect(due(now, today)).toBe('today');
  expect(due(move(early, 'done'), today)).toBeNull();
  expect(due(high, today)).toBeNull();
});

test('stored moves survive app reopen and event link edits', () => {
  const home = temporaryHome();
  const open = () => openApp(home.home, { keychain: memoryKeychain() });
  let app = open();
  try {
    const tasks = app.store.createCollection({ name: 'Synthetic tasks', fields: [
      ...app.store.getCollection('default-tasks').fields.filter(f => f.key !== 'status'),
      { key: 'status', label: 'Status', type: 'choice', options: [...stages] },
    ] });
    const events = app.store.createCollection({ name: 'Synthetic events', fields: [
      { key: 'title', label: 'Title', type: 'text' },
      { key: 'tasks', label: 'Tasks', type: 'relation', target: tasks.id },
    ] });
    const data = { title: 'Pack', priority: 'high', due_date: '2026-12-24', details: 'Keep' };
    const task = app.store.createRecords(tasks.id, [move(data, 'todo')])[0]!;
    app.store.updateRecord(task.id, move(task.data, 'in_progress'));
    const event = app.store.createRecords(events.id, [{ title: 'Trip', tasks: task.id }])[0]!;
    app.db.close();
    app = open();
    expect(app.store.getRecord(task.id).data).toMatchObject(move(data, 'in_progress'));
    expect(app.store.links.links(task.id).incoming[0]?.record.id).toBe(event.id);
    app.store.updateRecord(task.id, move(app.store.getRecord(task.id).data, 'done'));
    expect(app.store.links.links(task.id).incoming[0]?.record.id).toBe(event.id);
    app.store.updateRecord(event.id, { title: 'Trip', tasks: null });
    expect(app.store.links.links(task.id).incoming).toHaveLength(0);
    expect(app.store.getRecord(task.id).data).toMatchObject(move(data, 'done'));
  } finally {
    app.db.close();
    home.cleanup();
  }
});
