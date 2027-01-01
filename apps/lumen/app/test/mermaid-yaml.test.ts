import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** The files that hold a YAML reader, from all that `entry` can import. */
function yamlReaders(entry: string): string[] {
  const files = new Set([entry]);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(
      /(?:from|import)\s*\(?\s*"(\.[^"]+)"/gu
    )) {
      files.add(resolve(dirname(file), match[1]!));
    }
  }
  return [...files].filter((file) =>
    readFileSync(file, 'utf8').includes('duplicated mapping key')
  );
}

test('Mermaid has one YAML reader, and it shortens long list keys', async () => {
  const plugin = Bun.resolveSync('@streamdown/mermaid', import.meta.dir);
  const readers = yamlReaders(Bun.resolveSync('mermaid', dirname(plugin)));
  expect(readers).toHaveLength(1);
  const { load } = await import(readers[0]!);
  const items = Array.from({ length: 21 }, (_, index) => index + 1);
  expect(load('{ shape: rect, label: "First step" }')).toEqual({
    shape: 'rect',
    label: 'First step',
  });
  expect(load(`? [${items}]\n: long`)).toEqual({
    [`${items.slice(0, 20)}...`]: 'long',
  });
});
