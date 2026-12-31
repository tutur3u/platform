import assert from 'node:assert/strict';
import test from 'node:test';
import { mayAsk } from '../src/main/pages/apart.ts';
import { type Named, needsNewDocument } from '../src/shared/apps/apart.ts';

const NOTE = { kind: 'note', id: 'a' };
const CONTACT = { kind: 'contact', id: 'a' };
const CHANGES = ['read', 'add', 'change', 'remove', 'bringBack'];
/** The pages that share one document, and two of those that stand alone. */
const OTHERS: readonly Named[] = ['', 'apps', 'tools', 'chat', 'docs', 'cms'];

test('neither Notes nor Contacts reaches what the other one keeps', () => {
  for (const name of CHANGES) {
    assert.equal(mayAsk('apps', 'notes', name, NOTE), true, name);
    assert.equal(mayAsk('apps', 'contacts', name, CONTACT), true, name);
    assert.equal(mayAsk('apps', 'notes', name, CONTACT), false, name);
    assert.equal(mayAsk('apps', 'contacts', name, NOTE), false, name);
  }
  assert.equal(mayAsk('apps', 'notes', 'notes', {}), true);
  assert.equal(mayAsk('apps', 'notes', 'find', NOTE), true);
  assert.equal(mayAsk('apps', 'notes', 'contacts', {}), false);
  assert.equal(mayAsk('apps', 'notes', 'findContacts', {}), false);
  assert.equal(mayAsk('apps', 'contacts', 'contacts', {}), true);
  assert.equal(mayAsk('apps', 'contacts', 'findContacts', {}), true);
  assert.equal(mayAsk('apps', 'contacts', 'notes', {}), false);
  assert.equal(mayAsk('apps', 'contacts', 'find', CONTACT), false);
});

test('no other page reaches notes or people, also not at their address', () => {
  for (const page of OTHERS)
    for (const at of [page, 'notes', 'contacts'] as const) {
      const may = (name: string, value: object) =>
        mayAsk('apps', page, name, value, at);
      for (const name of [...CHANGES, 'changeSeen', 'find'])
        for (const value of [NOTE, CONTACT])
          assert.equal(may(name, value), false, `${page} ${at} ${name}`);
      for (const name of ['notes', 'contacts', 'findContacts'])
        assert.equal(may(name, {}), false, `${page} ${at} ${name}`);
    }
});

test('Notes and Contacts reach nothing of Chat, of Lumen or of the window', () => {
  const closed = ['chat.chats', 'chat.unsent', 'records.list', 'graph.map'];
  for (const app of ['notes', 'contacts'] as const)
    for (const at of [app, 'chat', 'apps'] as const)
      for (const name of [...closed, 'apps.open', 'apps.team', 'signIn'])
        assert.equal(mayAsk('apps', app, name, {}, at), false, name);
});

test('every way in and out of them takes a new document', () => {
  for (const app of ['notes', 'contacts'] as const) {
    for (const other of [...OTHERS, app === 'notes' ? 'contacts' : 'notes'])
      for (const [from, to] of [
        [app, other],
        [other, app],
      ] as [Named, Named][])
        assert.equal(needsNewDocument(from, to), true, `${from} ${to}`);
    assert.equal(needsNewDocument(app, app), false);
  }
});
