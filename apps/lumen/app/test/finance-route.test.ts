import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/db/database';
import { Store } from '../src/db/store';
import { breakdown, ledger, money, totals, transactions } from '../src/ui/routes/finance/ledger';

function row(id: string, kind: string, amount_minor: number, currency = 'USD', category = 'Travel', date = '2026-02-01') {
  return { id, collectionId: transactions, createdAt: 1, updatedAt: 1,
    data: { title: id, kind, amount_minor, currency, category, date } };
}
const pay = row('pay', 'income', 2020, 'usd', 'Work', '2026-01-31');
const rows = [pay, row('fare', 'expense', 2100), row('move', 'transfer', 40000), row('other', 'income', 7000, 'VND')];

test('independent currency balances exclude transfers', () => {
  const { entries } = ledger(rows);
  const groups = new Map(breakdown(entries, 'currency'));
  expect(totals(groups.get('USD')!)).toEqual({ income: 2020n, expense: 2100n, net: -80n });
  expect(totals(groups.get('VND')!)).toEqual({ income: 7000n, expense: 0n, net: 7000n });
  expect(() => totals(entries)).toThrow();
  expect(totals(ledger([row('a', 'income', Number.MAX_SAFE_INTEGER), row('b', 'income', 2)]).entries).net)
    .toBe(9007199254740993n);
});

test('category and month drilldowns preserve matching ids', () => {
  const usd = new Map(breakdown(ledger(rows).entries, 'currency')).get('USD')!;
  for (const [dimension, key] of [['category', 'Travel'], ['month', '2026-02']] as const) {
    const group = new Map(breakdown(usd, dimension)).get(key)!;
    expect(group.map(entry => entry.record.id)).toEqual(['fare', 'move']);
    expect(totals(group).net).toBe(-2100n);
  }
});

test('minor units, negative fractions and invalid data', () => {
  expect(money('USD', 'en')(-5n)).toMatch(/^-USD\s0\.05$/);
  expect(money('VND', 'en')(100n)).toMatch(/100$/);
  expect(money('KWD', 'en')(101n)).toMatch(/0\.101$/);
  expect(ledger([row('x', 'income', 1.5), row('x', 'income', -1), row('x', 'expense', 1, 'US1'),
    row('x', 'other', 2), row('x', 'expense', 1, 'USD', '', '2026-02-29')]).invalid).toBe(5);
});

test('transaction persists across link changes and database restart', () => {
  const fixtureId = 'finance-test-transactions';
  const dir = mkdtempSync(join(tmpdir(), 'finance-'));
  const path = join(dir, 'project.sqlite');
  let store = new Store(openDatabase(path));
  try {
    const title = { key: 'title', label: 'Title', type: 'text' };
    const target = store.createCollection({ name: 'Projects', fields: [title] });
    const project = store.createRecords(target.id, [{ title: 'Synthetic' }])[0]!;
    store.createCollection({ id: fixtureId, name: 'Transactions', fields: [
      title, ...['kind', 'currency', 'category'].map(key => ({ key, label: key, type: 'text' })),
      { key: 'date', label: 'Date', type: 'date' }, { key: 'amount_minor', label: 'Amount', type: 'number' },
      { key: 'project', label: 'Project', type: 'relation', target: target.id },
    ] });
    const record = store.createRecords(fixtureId, [pay.data])[0]!;
    store.updateRecord(record.id, { ...record.data, project: project.id });
    expect(store.links.links(project.id).incoming[0]?.record.id).toBe(record.id);
    store.db.close();
    store = new Store(openDatabase(path));
    expect(store.links.links(record.id).outgoing[0]?.record?.id).toBe(project.id);
    expect(totals(ledger(store.listRecords(fixtureId).records).entries).net).toBe(2020n);
    store.updateRecord(record.id, { ...store.getRecord(record.id).data, project: null });
    expect(store.links.links(project.id).incoming).toHaveLength(0);
    expect(totals(ledger(store.listRecords(fixtureId).records).entries).net).toBe(2020n);
  } finally {
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
