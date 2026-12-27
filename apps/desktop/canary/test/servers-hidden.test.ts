import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('../src/', import.meta.url));
const PAGES = fileURLToPath(new URL('../pages/src/', import.meta.url));

const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(?:cts|tsx?)$/.test(name))
    .map((name) => ({ name, text: readFileSync(join(folder, name), 'utf8') }));

/** The table with its calls, a call by its name, and the page with its link. */
const FOUND = /serversTable|['"`]servers\.[a-z]+['"`]|ai-servers/;
const names = (files: { name: string; text: string }[]) =>
  files.filter(({ text }) => FOUND.test(text)).map(({ name }) => name);

test('no call and no page for own AI servers is in this version', () => {
  const main = filesIn(SOURCE);
  const pages = filesIn(PAGES);
  assert.ok(main.some(({ name }) => name === 'main/main.ts'));
  assert.ok(pages.length > 10);
  assert.deepEqual(names(main), []);
  assert.deepEqual(names(pages), []);
});

test('the same look finds them when they are put back', () => {
  for (const text of [
    "import { serversTable } from './ai-servers/table.ts';",
    '        serversTable(',
    "  'servers.add': exactly({ draft }),",
    "import { AiServers } from './ai-servers.tsx';",
  ])
    assert.deepEqual(names([{ name: 'back', text }]), ['back'], text);
});
