// What the README and the private-file writer say about flushing to disk matches what the
// writer does: a refused folder flush fails the write, and on macOS fsync is no
// power-loss guarantee (Bun's fsyncSync does not use F_FULLFSYNC).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const flat = (text: string) => text.replace(/\s+/g, ' ');

test('the README says a refused folder flush fails the write, and what the flush does not cover on macOS', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const data = flat(readme.slice(readme.indexOf('## Your data'), readme.indexOf('## Tuturuuu CLI')));
  expect(data).toContain('On a file system that refuses to flush a folder, as some network shares do, such a write fails with an error');
  expect(data).toContain('On macOS the flush does not empty the drive\'s own write cache, so a power loss can still lose the last change');
});

test('the private-file writer claims power-loss safety only where its flush gives it', () => {
  const source = readFileSync(join(root, 'src', 'server', 'token.ts'), 'utf8');
  const doc = flat(source.slice(source.indexOf('/**'), source.indexOf('export function writePrivateFile')));
  expect(doc).toContain('After a crash of Lumen or of the system, the file holds');
  expect(doc.toLowerCase()).not.toContain('after a power loss the file holds');
  expect(doc).toContain('On macOS it does not');
  expect(doc).toContain('F_FULLFSYNC');
});
