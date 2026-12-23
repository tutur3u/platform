import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest } from './release-files.mjs';

// Bun puts a runtime for each system into the programs it compiles. It would
// fetch missing ones by itself, so exactly these are placed in its cache first.
const PINS = JSON.parse(
  await readFile(new URL('runtimes.json', import.meta.url), 'utf8')
);
const RELEASE = `https://github.com/oven-sh/bun/releases/download/bun-v${PINS.bun}`;
/** The name under which Bun looks for a runtime. */
export const runtimeFile = (name) => `${name}-v${PINS.bun}`;
const RUNTIME = /^bun-.+-v\d/u;

/**
 * Refuses a cache that lacks one of the pinned runtimes, changed one or has another.
 * Bun looks in the folder it is started in first, so there may be none.
 */
export async function checkRuntimes(cache, app, pins = PINS) {
  if ((await readdir(app)).some((name) => RUNTIME.test(name)))
    throw new Error('Unexpected Bun runtime beside the app');
  const expected = Object.keys(pins.files).map(runtimeFile);
  const found = (await readdir(cache)).filter((name) => RUNTIME.test(name));
  if (found.sort().join() !== expected.sort().join())
    throw new Error('Unexpected set of Bun runtimes');
  for (const [name, { program }] of Object.entries(pins.files))
    if ((await digest(join(cache, runtimeFile(name)))) !== program)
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
    await copyFile(join(temp, name, program), join(cache, runtimeFile(name)));
  }
  await checkRuntimes(cache, temp);
}
