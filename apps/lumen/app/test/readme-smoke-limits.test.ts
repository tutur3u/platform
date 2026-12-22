// The README's smoke section states what the smoke harness does not guard against, and where
// each limit is tracked, next to what it does guard.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const readme = readFileSync(join(import.meta.dir, '..', 'README.md'), 'utf8');
const start = readme.indexOf('To smoke-test a fresh clone');
const end = readme.indexOf('The design and its security rules');
const smoke = readme.slice(start, end);

test('the smoke section has its own known limits, each with its tracking id, and nothing else has them', () => {
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  const limits = smoke.slice(smoke.indexOf('Known limits of the smoke harness:'));
  expect(limits.length).toBeLessThan(smoke.length);
  const items = limits.split('\n- ').slice(1);
  const reuse = items.find((item) => item.includes('GH-1200')) ?? '';
  const fixtures = items.find((item) => item.includes('GH-1201')) ?? '';
  expect(reuse.replace(/\s+/g, ' ')).toMatch(/process by its id.*reused.*between the lookup and the signal/);
  expect(fixtures.replace(/\s+/g, ' ')).toMatch(/DevTools stand-ins.*command text/);
  for (const id of ['GH-1200', 'GH-1201']) expect(readme.split(id).length - 1).toBe(1);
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
