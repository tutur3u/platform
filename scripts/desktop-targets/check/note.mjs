// Usage: note.mjs write|read APP FOLDER. Saves one made-up note in the app's own
// planner store, or finds it again in a new process. A throwaway key file stands
// in for the Keychain, which the app asks only when it is signed.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const TITLE = 'Made-up note: rice in stock, 12 kilos';
const [mode, app, folder] = process.argv.slice(2);
const load = (file) => import(pathToFileURL(join(app, 'dist/main', file)).href);
const { fileKeychain } = await load('dev/key-file.js');
const { Places } = await load('this-mac/places.js');
const { firstLists, Store } = await load('this-mac/store.js');

const chain = fileKeychain(join(folder, 'made-up-key'));
const places = new Places(join(folder, 'This Mac'));
const names = { todo: 'To do', done: 'Done' };
const now = () => new Date();

async function openStore(place) {
  const found = await place.look(chain);
  assert.equal(found.state, 'good');
  const db = place.open(found.key);
  return new Store(db, {
    names,
    now,
    copy: (kind) => place.copy(db, found.key, kind),
    copyFailed(error) {
      throw error;
    },
  });
}

if (mode === 'write') {
  const place = places.fresh();
  const { db } = await place.create(chain, (made) =>
    firstLists(made, { names, now })
  );
  db.close();
  places.use(place);
  const store = await openStore(place);
  store.add('note', {
    title: TITLE,
    archived: false,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  });
  store.db.close();
  console.log('Saved the made-up note');
} else {
  assert.equal(mode, 'read');
  const found = places.which();
  assert.equal(found.state, 'use');
  const store = await openStore(found.place);
  const titles = store.db.prepare('SELECT title FROM notes').all();
  assert.deepEqual(
    titles.map(({ title }) => title),
    [TITLE]
  );
  store.db.close();
  console.log('Found the made-up note again in a new process');
}
