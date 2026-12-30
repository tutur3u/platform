import { readGuestSnapshot } from '../src/flutter-upgrade/guest-snapshot';
import { crypto, guest, key } from './fixtures/hive';

test('preserves the Dart guest box across repeated reads without merging products', () => {
  const original = guest.slice();
  const snapshot = readGuestSnapshot(guest, key, crypto);
  expect(snapshot.status).toBe('ready');
  if (snapshot.status !== 'ready') throw new Error('Unreadable guest fixture');
  expect(snapshot.records).toHaveLength(4);
  expect(snapshot.records).toEqual(
    expect.arrayContaining([
      {
        product: 'tasks',
        id: 'a:b',
        raw: '{"title":"Công việc","id":"stale","done":true}',
      },
      {
        product: 'finance',
        id: 'a:b',
        raw: '{"amount":-1250,"currency":"USD"}',
      },
      {
        product: 'import-receipts-v1',
        id: 'a'.repeat(64),
        raw: '{"copies":{"r1":"op1"},"revision":"r1"}',
      },
      { product: 'unlisted', id: 'x', raw: '{"version":9007199254740993}' },
    ])
  );
  expect(readGuestSnapshot(guest, key, crypto)).toEqual(snapshot);
  expect(guest).toEqual(original);
});

test('never exposes a deleted note when the final deletion frame is incomplete', () => {
  const cut = guest.slice(0, -1);
  const before = cut.slice();
  expect(readGuestSnapshot(cut, key, crypto)).toEqual({ status: 'unreadable' });
  expect(cut).toEqual(before);
});

test('unavailable or incorrect keys do not produce an empty migration', () => {
  for (const size of [0, 32]) {
    expect(readGuestSnapshot(guest, new Uint8Array(size), crypto)).toEqual({
      status: 'unreadable',
    });
  }
});
