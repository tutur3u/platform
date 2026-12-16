import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../../../..');
// A template that puts the active locale into a URL path.
const LOCALE_SEGMENT = /\/\$\{(?:await\s+)?(?:(?:use|get)Locale\(\)|locale)\}/u;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name)
      ? [path]
      : [];
  });
}

describe('wiki in-app URLs', () => {
  it('never carry the locale; it lives in the locale cookie', () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, index) => ({ line, index }))
        // Links into the platform (`TTR_URL`) keep Web's locale routing.
        .filter(
          ({ line }) => LOCALE_SEGMENT.test(line) && !line.includes('TTR_URL')
        )
        .map(({ index }) => `${relative(SRC, file)}:${index + 1}`)
    );
    expect(offenders).toEqual([]);
  });
});
