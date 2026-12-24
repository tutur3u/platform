import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FOLDER = join(import.meta.dir, '../src/ui/i18n');

for (const language of ['en', 'vi']) {
  test(`every text has a name of its own (${language})`, () => {
    // The files are spread into one list, so a second text with the same name would silently replace the first.
    const seen = new Map<string, string>(), twice: string[] = [];
    for (const file of readdirSync(FOLDER).filter((name) => name === `${language}.ts` || name.startsWith(`${language}-`))) {
      for (const [, name] of readFileSync(join(FOLDER, file), 'utf8').matchAll(/^ {2}'([^']+)':/gm)) {
        if (seen.has(name!)) twice.push(`${name}: ${seen.get(name!)} and ${file}`);
        seen.set(name!, file);
      }
    }
    expect(seen.size).toBeGreaterThan(1000);
    expect(twice).toEqual([]);
  });
}
