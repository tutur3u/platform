// The phone's one entry, shared by several accounts.
// Synthetic fixtures only. No real people or accounts.
import { KeptAccounts } from '../src/data/kept-accounts';
import { KeptEntries } from '../src/data/kept-entries';
import { FakeEntry } from './kept-entry';

test('each account has a part of its own', async () => {
  const entry = new FakeEntry();
  const accounts = new KeptAccounts(entry);
  await accounts.write('one', { entries: [1] });
  await accounts.write('two', { entries: [2] });
  expect(await accounts.read('one')).toEqual({ entries: [1] });
  expect(await accounts.owners()).toEqual(['one', 'two']);
  await accounts.write('two', null);
  expect(await accounts.read('two')).toBeNull();
  expect(await accounts.read('one')).toEqual({ entries: [1] });
  await accounts.write('one', null);
  expect(entry.value).toBeNull();
});

test('what was kept when there was room for one account is found', async () => {
  const entry = new FakeEntry();
  entry.value = JSON.stringify({ version: 1, userId: 'one', entries: [1] });
  const accounts = new KeptAccounts(entry);
  expect(await accounts.read('two')).toBeNull();
  await accounts.write('two', { entries: [2] });
  expect(await accounts.read('one')).toEqual({ entries: [1] });
});

test('no name of an account reaches beyond the accounts', async () => {
  const accounts = new KeptAccounts(new FakeEntry());
  expect(await accounts.read('constructor')).toBeNull();
  expect(await accounts.read('__proto__')).toBeNull();
});

test('entries wait for their account, and no other one sees or deletes them', async () => {
  const entries = new KeptEntries(new FakeEntry());
  const add = (userId: string, key: string) =>
    entries.for(userId, 'mine').add({
      key,
      habitId: 'water',
      content: {
        entryDate: '2026-06-10',
        values: { value: 2 },
        note: null,
        tags: [],
      },
      loggedAt: '2026-06-10T04:00:00.000Z',
    });
  entries.openFor('one');
  await add('one', 'key-1');
  expect(await entries.unsaved('one')).toEqual(['habitsEntriesKept']);

  entries.openFor('two');
  // What the earlier account still does changes nothing.
  await expect(add('one', 'key-2')).rejects.toThrow();
  expect(await entries.for('one', 'mine').read()).toEqual([]);
  expect(await entries.for('two', 'mine').read()).toEqual([]);
  await add('two', 'key-3');
  await entries.forget('two');

  entries.openFor('one');
  expect(await entries.for('one', 'mine').read()).toMatchObject([
    { key: 'key-1' },
  ]);
  expect(await entries.workspacesOf('one')).toEqual(['mine']);
});
