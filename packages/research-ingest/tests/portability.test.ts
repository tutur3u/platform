import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

const packages = join(import.meta.dirname, '..', '..');

async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) =>
      entry.isDirectory()
        ? sources(join(directory, entry.name))
        : Promise.resolve(
            entry.name.endsWith('.ts') ? [join(directory, entry.name)] : []
          )
    )
  );
  return nested.flat();
}

const forbidden =
  /(?:\bfrom\s+|\bimport\s*\(?\s*)['"](node:[^'"]+|fs|path|os|child_process|next(\/[^'"]*)?|react(-dom)?(\/[^'"]*)?|cloudflare:[^'"]+|@cloudflare\/[^'"]+|@tuturuuu\/research-cloudflare)['"]/;

test('portable ingest and generator sources import no Node, Next, React or Cloudflare runtime', async () => {
  for (const sample of [
    "import { readFile } from 'node:fs';",
    "import 'node:fs';",
    "await import('node:fs')",
    "export { x } from 'react';",
  ])
    expect(forbidden.test(sample), sample).toBe(true);
  const files = [
    ...(await sources(join(packages, 'research-ingest', 'src'))),
    ...(await sources(join(packages, 'research-generator', 'src'))),
  ].filter((file) => !/research-ingest\/src\/(node|cli)\//.test(file));
  expect(files.length).toBeGreaterThan(15);
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    expect(forbidden.test(source), relative(packages, file)).toBe(false);
    expect(
      /\b(process\.|Buffer\.|require\()/.test(source),
      relative(packages, file)
    ).toBe(false);
  }
});

test('ingest never shells out or evaluates file contents', async () => {
  for (const file of await sources(join(packages, 'research-ingest', 'src'))) {
    const source = await readFile(file, 'utf8');
    expect(
      /child_process|(?<![.\w])eval\(|new Function\(|(?<![.\w])(exec|execSync|execFile|spawn|spawnSync)\(/.test(
        source
      ),
      relative(packages, file)
    ).toBe(false);
  }
});
