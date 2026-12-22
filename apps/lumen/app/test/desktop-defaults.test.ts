import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { temporaryHome } from './helpers';

test('desktop defaults survive an upgrade, links, legacy edits and restart', () => {
  const temporary = temporaryHome();
  let app = openApp(temporary.home);
  try {
    const tasks = 'default-tasks';
    const fields = app.store.getCollection(tasks).fields.filter(f => f.key !== 'status');
    app.db.query('UPDATE collections SET fields=? WHERE id=?').run(JSON.stringify(fields), tasks);
    app.db.query("DELETE FROM collections WHERE id IN ('default-events','default-transactions')").run();
    app.store.importRecords(tasks, [{ title: 'Workshop', done: true, extra: 'retained' }]);
    app.db.close();
    app = openApp(temporary.home);
    const task = app.store.listRecords(tasks).records[0]!;
    expect(app.store.updateRecord(task.id, { title: 'Plan', done: true }).data)
      .toMatchObject({ status: 'done', done: true, extra: 'retained' });
    expect(app.store.updateRecord(task.id, { title: 'Plan', done: false, status: 'in_progress' }).data)
      .toMatchObject({ done: false, status: 'in_progress', extra: 'retained' });
    const event = { title: 'Workshop', tasks: task.id, start_date: '2026-12-20', end_date: '2026-12-21' };
    const [saved] = app.store.createRecords('default-events', [event]);
    expect(() => app.store.createRecords('default-events', [{ ...event, end_date: '2026-12-19' }])).toThrow();
    expect(() => app.store.createRecords('default-events', [{ ...event, start_time: '08:30' }])).toThrow();
    expect(() => app.store.createRecords('default-events', [{ ...event, tasks: 'missing' }])).toThrow();
    const tx = { title: 'Supplies', date: '2026-12-20', amount_minor: 1200, kind: 'expense', currency: 'VND' };
    app.store.createRecords('default-transactions', [tx]);
    for (const change of [{ currency: 'ZZZ' }, { amount_minor: 0 }, { amount_minor: 1.2 }, { amount_minor: 2 ** 53 }]) {
      expect(() => app.store.createRecords('default-transactions', [{ ...tx, ...change }])).toThrow();
    }
    app.db.close();
    app = openApp(temporary.home);
    expect(app.store.getRecord(saved!.id).data.tasks).toBe(task.id);
    expect(app.store.getCollection(tasks).fields.filter(f => f.key === 'status')).toHaveLength(1);
    expect(app.store.listRecords('default-transactions').total).toBe(1);
    for (const id of ['default-events', 'default-transactions']) {
      expect(() => app.store.deleteCollection(id)).toThrow('cannot_delete_default');
      expect(() => app.store.updateFields(id, fields)).toThrow('cannot_edit_default');
    }
  } finally {
    app.db.close();
    temporary.cleanup();
  }
});
