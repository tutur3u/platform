import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from './release-files.mjs';

// Bun puts a runtime for each system into the programs it compiles. It would
// fetch missing ones by itself, so exactly these are placed in its cache first.
const PINS = JSON.parse(
  await readFile(new URL('runtimes.json', import.meta.url), 'utf8')
);
const RELEASE = `https://github.com/oven-sh/bun/releases/download/bun-v${PINS.bun}`;
const cached = (cache, name) => join(cache, `${name}-v${PINS.bun}`);

/** Refuses a cache that lacks one of the pinned runtimes, changed one or has another. */
export async function checkRuntimes(cache, pins = PINS) {
  const expected = Object.keys(pins.files).map(
    (name) => `${name}-v${pins.bun}`
  );
  const found = (await readdir(cache)).filter((name) =>
    /^bun-.+-v\d/u.test(name)
  );
  if (found.sort().join() !== expected.sort().join())
    throw new Error('Unexpected set of Bun runtimes');
  for (const [name, { program }] of Object.entries(pins.files))
    if ((await digest(join(cache, `${name}-v${pins.bun}`))) !== program)
      throw new Error(`Another ${name} than the pinned one`);
}

/** Fetches the pinned runtimes and places them where Bun looks for them. */
export async function placeRuntimes(cache, temp, run = execFileSync) {
  await mkdir(cache, { recursive: true });
  await mkdir(temp);
  for (const [name, { archive }] of Object.entries(PINS.files)) {
    const file = join(temp, `${name}.zip`);
    run('curl', [
      '-qfsSL',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--retry',
      '3',
      '--max-time',
      '300',
      '-o',
      file,
      `${RELEASE}/${name}.zip`,
    ]);
    if ((await digest(file)) !== archive)
      throw new Error(`Another ${name}.zip than the pinned one`);
    run('unzip', ['-q', file, '-d', temp]);
    const program = name.includes('windows') ? 'bun.exe' : 'bun';
    await copyFile(join(temp, name, program), cached(cache, name));
  }
  await checkRuntimes(cache);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [mode, cache, temp] = process.argv.slice(2);
  if (mode === 'place' && cache && temp) await placeRuntimes(cache, temp);
  else if (mode === 'check' && cache) await checkRuntimes(cache);
  else
    throw new Error('Usage: runtimes.mjs place <cache> <temp> | check <cache>');
}
