import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check } from './canonical-links.mjs';

for (const expression of [
  '`${wsPath}/boards/1`',
  '`${wsPath}\\\\boards\\\\1`',
  'wsPath + "/boards/1"',
  '`${origin}${wsPath}/boards/1`',
  'wsPath.concat("/boards/1")',
  '`${wsPath}/documents/doc-1`',
  '`${wsPrefix}notamount/boards/1`',
  'String.raw`/team/boards/1`',
  'String.raw`${origin}\\team\\boards\\1`',
  ...['%2f', '%2F', '%5c', '%5C', '%252f', '／', '﹨'].map(
    (separator) => '`${localePrefix}' + separator + 'team/boards/1`'
  ),
  '`${scheme}:/tasks.tuturuuu.com/team/boards/1`',
  '`${scheme}:\\\\tasks.tuturuuu.com/team/boards/1`',
  '`${wsPrefix}boards/100%`',
  '"/team"["concat"]("/boards/1")',
  '"/team"?.concat("/boards/1")',
  '"/team".concat?.("/boards/1")',
  '`${wsPath}/tasks/team`',
]) {
  test('workspace destination ' + expression, () => {
    assert.deepEqual(check('const href = ' + expression), [1]);
  });
}

for (const expression of [
  '`${used}/${total}%`',
  '`${used}/${total}: ${pct}%`',
  '`${used}/${total}(${pct}%)`',
  '`${used}/${total} (${pct}% / 100%)`',
  '`${a}/${b}/${c} (${pct}%)`',
  '"/tasks/team/100%25/a%2520b"',
  '"/tasks/team/100%25fe"',
  '`${wsPrefix}tasks/team/boards/1`',
  '`${baseUrlWithTrailingSlash}tasks/team/boards/1`',
  '`${origin}${localePrefix}/tasks/team/boards/1`',
]) {
  test('formatted data or mounted link ' + expression, () => {
    assert.deepEqual(check('const href = ' + expression), []);
  });
}

test('display settings transport is scoped to its resolver', () => {
  const file = 'packages/sdk/src/cli/upskii/workspaces-settings-command.ts';
  const code =
    'function resolveSettingsPath(apiBase) {return `${apiBase}/admin/display-preferences`;}';
  assert.deepEqual(check(code, file), []);
  assert.deepEqual(check(code, 'another.ts'), [1]);
  assert.deepEqual(
    check(code.replace('resolveSettingsPath', 'other'), file),
    [1]
  );
  assert.deepEqual(
    check(code.replace('display-preferences', 'users'), file),
    [1]
  );
  assert.deepEqual(check(code.replaceAll('apiBase', 'workspace'), file), [1]);
});

for (const expression of [
  '`${wsPath}/tasks/boards/${id}`',
  '`${wsPath}/finance/transactions/${id}`',
  '`${wsPath}/tasks/boards/1`',
]) {
  test('nested workspace section ' + expression, () => {
    assert.deepEqual(check('const href = ' + expression), [1]);
  });
}
