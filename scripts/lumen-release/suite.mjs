import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, readFile } from 'node:fs/promises';

/** Lumen's whole test suite, as in its package.json. */
export const SUITE = ['test', '--timeout', '60000', './test'];
/** The tests that a system may leave out. A Mac runs all that Linux cannot. */
export const ALLOWED_SKIPS = JSON.parse(
  await readFile(new URL('skipped-tests.json', import.meta.url), 'utf8')
);
/**
 * The files that run on a Mac when Linux runs the whole suite, and what they leave out there.
 * `desktop` names the ones beside the Mac app's own code that start its program.
 */
export const MAC_TESTS = JSON.parse(
  await readFile(new URL('mac-tests.json', import.meta.url), 'utf8')
);

/** Reads Bun's report and refuses a test that was left out without being listed. */
export function countTests(output, allowed) {
  const number = (word) =>
    Number(
      [...output.matchAll(new RegExp(`^ *(\\d+) ${word}$`, 'gmu'))].at(
        -1
      )?.[1] ?? 0
    );
  const passed = number('pass');
  if (!/^Ran \d+ tests? across \d+ files?\./mu.test(output) || passed === 0)
    throw new Error('Bun reported no tests');
  // Bun names every one where it was left out, and all of them again at the end.
  const [report] = output.split(/^\d+ tests? (?:skipped|todo):$/mu);
  const skipped = [
    ...report.matchAll(/^\((?:skip|todo)\) (.+?)(?: \[[\d.]+ms\])?$/gmu),
  ].map(([, name]) => name);
  if (skipped.length !== number('skip') + number('todo'))
    throw new Error('Bun did not name every test that was left out');
  const left = [...allowed];
  for (const name of skipped) {
    const at = left.indexOf(name);
    if (at < 0) throw new Error(`Left out without being listed: ${name}`);
    left.splice(at, 1);
  }
  return { passed, skipped };
}

/** Runs tests with Bun, shows their report and returns what ran and what did not. */
export async function runSuite(bun, args, { cwd, env, allowed }) {
  const child = spawn(bun, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding('utf8').on('data', (text) => {
      output += text;
      process.stdout.write(text);
    });
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error('Tests failed');
  return countTests(output, allowed);
}

/** Says what ran and what did not, also in the summary of the run. */
export async function tell(what, system, { passed, skipped }, env) {
  const text = `${what}: ${passed} passed, ${skipped.length} left out on ${system}\n`;
  process.stdout.write(text);
  if (env.GITHUB_STEP_SUMMARY)
    await appendFile(
      env.GITHUB_STEP_SUMMARY,
      `${text}\n${skipped.map((name) => `- ${name}\n`).join('')}\n`
    );
}

/** What Linux leaves out, and what is not the same on both systems. */
export async function testMac(env, platform = process.platform) {
  if (platform !== 'darwin') throw new Error('These tests need a Mac');
  const { linuxLeavesOut, onBothSystems, leftOut } = MAC_TESTS;
  const files = [...linuxLeavesOut, ...onBothSystems];
  const result = await runSuite(
    'bun',
    [...SUITE.slice(0, -1), ...files.map((name) => `./test/${name}`)],
    { env, allowed: leftOut }
  );
  if (result.skipped.length !== leftOut.length)
    throw new Error('Not exactly the listed tests were left out');
  await tell('Tests that need a Mac', 'a Mac', result, env);
}

/** One of the four parts, on Linux or a Mac. */
export async function testPart(part, env, platform = process.platform) {
  if (!/^[1-4]$/u.test(part)) throw new Error('Pass the part, 1 to 4');
  const [system, allowed] =
    platform === 'darwin'
      ? ['a Mac', ALLOWED_SKIPS.mac]
      : ['Linux', ALLOWED_SKIPS.linux];
  const [test, ...rest] = SUITE;
  const result = await runSuite('bun', [test, `--shard=${part}/4`, ...rest], {
    env,
    allowed,
  });
  await tell(`Part ${part} of 4`, system, result, env);
}
