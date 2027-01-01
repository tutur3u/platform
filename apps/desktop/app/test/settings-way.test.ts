import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from '../src/main/pages/bridge.ts';
import { SettingsKept } from '../src/main/settings/kept.ts';
import { settingsTable } from '../src/main/settings/table.ts';
import type { AppFacts, SettingsWay } from '../src/shared/settings.ts';

const page: Page = { project: null, isCurrent: () => true };

test('settings leads only to the places that are written out', async () => {
  const went: SettingsWay[] = [];
  const table = settingsTable({
    facts: () => ({}) as AppFacts,
    close: () => assert.fail('It has to stay open'),
    go: (way) => void went.push(way),
    fold: () => assert.fail('Nobody asked for it'),
    offline: () => assert.fail('Nobody asked for it'),
    kept: new SettingsKept('/nowhere/settings-kept.json'),
    updates: () => null,
    needsConnection: () => false,
    exportCopy() {},
  });
  const go = async (way: unknown) => {
    const answer = await table.run('settings.go', way, () => true, page);
    // The page has its answer before Settings closes.
    await new Promise((resolve) => setImmediate(resolve));
    return answer.ok;
  };
  assert.ok(table.afterClick?.includes('settings.go'));
  assert.ok(await go({ to: 'sign-in' }));
  assert.ok(await go({ to: 'apps' }));
  assert.deepEqual(went, [{ to: 'sign-in' }, { to: 'apps' }]);
  for (const wrong of [
    null,
    'sign-in',
    {},
    { to: 'sign-in', page: 'about' },
    { to: 'sign-in', url: 'https://example.com' },
    { to: ['sign-in'] },
    { to: 'https://example.com' },
  ])
    assert.equal(await go(wrong), false, JSON.stringify(wrong));
  assert.equal(went.length, 2);
});
