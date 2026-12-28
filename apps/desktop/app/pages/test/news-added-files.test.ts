import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADDED, filesOf } from '../src/ui/app/settings/news-added';

const FOLDER = join(import.meta.dir, '../news-added');

test('every added picture is there in its size, and no other file', () => {
  const pictures = ADDED.flatMap(filesOf);
  expect(readdirSync(FOLDER).toSorted()).toEqual(
    pictures.map(({ file }) => file).toSorted()
  );
  let all = 0;
  for (const { file, width, height } of pictures) {
    const bytes = readFileSync(join(FOLDER, file));
    // With its colours named, a picture says its size in these places, less one.
    expect(bytes.toString('latin1', 8, 16)).toBe('WEBPVP8X');
    expect([bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1]).toEqual([
      width,
      height,
    ]);
    all += bytes.length;
  }
  // `news.mjs` allows 10 MB for the pictures of the builds themselves.
  expect(all).toBeLessThan(2_000_000);
});
