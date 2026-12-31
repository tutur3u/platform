// Runs one test file and reads the names of the tests that really ran.
// bun tests.ts FOLDER FILE NAME...
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [folder, file, ...names] = process.argv.slice(2);
if (!folder || !file || !names.length)
  throw new Error('usage: FOLDER FILE NAME...');
const report = resolve(join(process.env.RUNNER_TEMP ?? '.', 'tests.xml'));
const { exitCode } = Bun.spawnSync(
  [
    process.execPath,
    'test',
    '--timeout',
    '75000',
    '--reporter=junit',
    `--reporter-outfile=${report}`,
    `./${file}`,
  ],
  { cwd: resolve(folder), stdio: ['ignore', 'inherit', 'inherit'] }
);
const text = (value: string) =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
let bad = exitCode === 0 ? 0 : 1;
const ran = new Map<string, boolean>();
for (const [, tag, closed, inside] of readFileSync(report, 'utf8').matchAll(
  /<testcase\b([^>]*?)(?:(\/)>|>([\s\S]*?)<\/testcase>)/g
)) {
  const name = text(/\bname="([^"]*)"/.exec(tag!)?.[1] ?? '');
  const good =
    closed !== undefined || !/<(?:failure|error|skipped)\b/.test(inside ?? '');
  ran.set(name, good);
  if (!good) bad += 1;
}
for (const name of names) {
  const good = ran.get(name) === true;
  console.log(`${good ? 'RAN' : 'MISSING OR FAILED'} ${name}`);
  if (!good) bad += 1;
}
console.log(`${file}: ${ran.size} tests, exit ${exitCode}`);
if (bad || !ran.size) process.exit(1);
