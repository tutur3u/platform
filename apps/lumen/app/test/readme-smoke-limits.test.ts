// The README's smoke section states what the smoke harness does not guard against, next to
// what it does guard.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');
const start = readme.indexOf('To smoke-test a fresh clone');
const end = readme.indexOf('\n## ', start);
const smoke = readme.slice(start, end);

test('the smoke section has its own known limits, and nothing else has them', () => {
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const limits = smoke.slice(smoke.indexOf('Known limits of the smoke harness:'));
  expect(limits.length).toBeLessThan(smoke.length);
  const items = limits.split('\n- ').slice(1);
  const reuse = items.find((item) => item.includes('reused')) ?? '';
  expect(reuse.replace(/\s+/g, ' ')).toMatch(/process by its id.*reused.*between the lookup and the signal/);
  expect(readme.split('Known limits of the smoke harness:').length - 1).toBe(1);
});

test('the smoke section says that a process which only carries the run id is reported and left running', () => {
  const text = smoke.replace(/\s+/g, ' ');
  expect(text).toContain('only when that run recorded its process id and start time, both still agree, and the process carries that run\'s id');
  expect(text).toContain('A process that only carries the id is listed as NOT CLEANED with its number and left running.');
});

test('the smoke section says what it now does with a session token and a stray Chrome', () => {
  const text = smoke.replace(/\s+/g, ' ');
  expect(text).not.toContain('the token is the one recorded for it');
  expect(text).toContain('a token in any other data folder is left in place and reported');
  expect(text).toContain('a Chrome not seen to exit after SIGKILL');
  expect(text).toMatch(/`\$TMPDIR`, whose path must have no whitespace/);
});

test('the smoke section says a Chrome record it cannot read, an older one included, stays until removed by hand', () => {
  const text = smoke.replace(/\s+/g, ' ');
  expect(text).toContain(
    'A Chrome record that is not exactly the two lines a run writes, the Chrome\'s process id and the profile the record is named after, stays NOT CLEANED with its folder until you remove it by hand.'
  );
  expect(text).toContain('Records written by older versions of the smoke hold only a process id, so they stay too.');
});
