import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { APART_APPS } from '../src/shared/apps/apart.ts';

const UI = fileURLToPath(new URL('../pages/src/ui', import.meta.url));
/** Everything that Chromium keeps for a page, or passes on to another one. */
const KEEPS =
  /\b(?:localStorage|sessionStorage|indexedDB|BroadcastChannel|cookieStore|openDatabase|SharedWorker|serviceWorker)\b|\bcaches\.|\bdocument\.cookie\b|\bgetDirectory\(/;

const files = readdirSync(UI, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map((entry) => join(entry.parentPath, entry.name));
const keeping = files
  .filter((path) => KEEPS.test(readFileSync(path, 'utf8')))
  .map((path) => relative(UI, path).replaceAll('\\', '/'));

test('the pages of the apps that stand alone keep nothing in the browser', () => {
  // They share one storage, so one of them could read there what another keeps.
  const named = (app: string) => (app === 'notes' ? 'own-notes' : app);
  const routes = APART_APPS.map((app) => `routes/${named(app)}`);
  for (const part of ['office', ...routes]) {
    const all = files.filter((path) => path.startsWith(join(UI, part, '/')));
    assert.ok(all.length > 0, part);
    assert.deepEqual(
      keeping.filter((path) => path.startsWith(`${part}/`)),
      [],
      part
    );
  }
});

test('no other part of the pages starts to keep something there', () => {
  // How it looks, which model was chosen, and Lumen's own chat and samples.
  assert.deepEqual(keeping.sort(), [
    'chat-actions.ts',
    'components/chat-view.tsx',
    'lib/sidebar-layout.ts',
    'lib/window-model.ts',
    'preferences.ts',
    'samples-api.ts',
    'saved-preferences.ts',
  ]);
});
