import { describe, expect, test } from 'bun:test';
import type { Collection, StoredRecord } from '../src/db/store';
import { exportCollection, exportFileName } from '../src/domain/export';

const collection: Collection = {
  id: 'c',
  kind: 'dataset',
  name: 'Đơn hàng 2027',
  fields: [
    { key: 'a', label: 'Name', type: 'text' },
    { key: 'b', label: 'Amount', type: 'number' },
  ],
  createdAt: 0,
  updatedAt: 0,
  count: 1,
};

const record = (a: string, b: number): StoredRecord => ({
  id: a,
  collectionId: 'c',
  data: { a, b },
  createdAt: 0,
  updatedAt: 0,
});

describe('export', () => {
  test('quotes separators and keeps formulas as text', () => {
    const csv = exportCollection(
      collection,
      [record('=HYPERLINK("http://x")', -5), record('+1', 2), record('a,b\nc', 3), record('@x', 1)],
      'csv'
    );
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Name,Amount');
    expect(lines[1]).toBe(`"'=HYPERLINK(""http://x"")",-5`);
    expect(lines[2]).toBe("'+1,2");
    expect(lines[3]).toBe('"a,b\nc",3');
    expect(lines[4]).toBe("'@x,1");
  });

  test('formulas behind invisible or full-width characters stay text', () => {
    for (const text of ['\u200b=1+1', '\ufeff+1', '\u00a0-1', '\uff1d1+1', '\uff20x', '\t1']) {
      expect(exportCollection(collection, [record(text, 1)], 'csv').split('\r\n')[1]).toBe(`'${text},1`);
    }
  });

  test('JSON holds fields and values', () => {
    expect(JSON.parse(exportCollection(collection, [record('x', 1)], 'json'))).toEqual({
      collection: { name: collection.name, fields: collection.fields },
      records: [{ a: 'x', b: 1 }],
    });
  });

  test('file names are safe ASCII', () => {
    expect(exportFileName(collection, 'csv')).toBe('don-hang-2027.csv');
    expect(exportFileName({ ...collection, name: '../..' }, 'json')).toBe('collection.json');
  });
});
