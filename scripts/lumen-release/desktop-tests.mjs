import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { run } from 'node:test';
import { spec } from 'node:test/reporters';
import { MAC_TESTS, tell } from './suite.mjs';

/** Every test file beside the Mac app's own code. Linux cannot start its program. */
export async function desktopTests(app, platform = process.platform) {
  return (await readdir(join(app, 'desktop')))
    .filter((name) => /^(?:.+\.)?test\.cjs$/u.test(name))
    .filter(
      (name) => platform === 'darwin' || !MAC_TESTS.desktop.includes(name)
    )
    .sort()
    .map((name) => join(app, 'desktop', name));
}

/**
 * Runs them with Node and refuses a test that was left out and a file without tests.
 * On a Mac, the built program has to be beside them.
 */
export async function testDesktop(app, env, platform = process.platform) {
  const files = await desktopTests(app, platform);
  if (files.length === 0) throw new Error('There are no desktop tests');
  const passed = new Map(files.map((file) => [file, 0]));
  const wrong = [];
  const tests = run({ files, concurrency: true });
  tests.on('test:fail', ({ name }) => wrong.push(`failed: ${name}`));
  tests.on('test:pass', ({ name, skip, todo, details, entryFile }) => {
    if (skip !== undefined || todo !== undefined)
      wrong.push(`left out: ${name}`);
    // Without `entryFile` it is the file itself, because no test of it ran.
    else if (entryFile !== undefined && details.type !== 'suite')
      passed.set(entryFile, passed.get(entryFile) + 1);
  });
  for await (const text of tests.compose(spec)) process.stdout.write(text);
  for (const [file, count] of passed)
    if (count === 0) wrong.push(`no test passed in ${basename(file)}`);
  if (wrong.length > 0) throw new Error(`Desktop tests\n${wrong.join('\n')}`);
  const sum = [...passed.values()].reduce((all, count) => all + count);
  const system = platform === 'darwin' ? 'a Mac' : 'Linux';
  await tell('Desktop tests', system, { passed: sum, skipped: [] }, env);
}
