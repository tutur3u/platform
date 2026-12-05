import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const pinPath = 'scripts/ci/wave1-native-history-baseline-pins.json';
const rules = readFileSync(
  new URL('../../.github/CODEOWNERS', import.meta.url),
  'utf8'
)
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => line.split(/\s+/u));

function matches(pattern, path) {
  const anchored = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  return anchored.endsWith('/') ? path.startsWith(anchored) : path === anchored;
}

test('only @vhpx owns the Wave-1 baseline pin file', () => {
  // CODEOWNERS applies the last matching rule.
  const owners = rules.filter(([pattern]) => matches(pattern, pinPath)).at(-1);
  assert.deepEqual(owners, [`/${pinPath}`, '@vhpx']);
});
