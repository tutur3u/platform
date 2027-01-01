import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APART_APPS, SHARED_APPS } from '../src/shared/apps/apart.ts';
import { isInBuild, ONLY_IN_DEV } from '../src/shared/apps/only-in-dev.ts';
import type { Channel } from '../src/shared/news/entries.ts';

test('a page for Dev alone is in no other version, also not in a new one', () => {
  const others = ['stable', 'nightly', 'canary', 'sandbox', ''] as Channel[];
  for (const channel of others) {
    assert.equal(isInBuild('finance', channel, ['finance']), false, channel);
    assert.equal(isInBuild('notes', channel, ['finance']), true, channel);
  }
  assert.ok(isInBuild('finance', 'dev', ['finance']));
});

test('each line names an app that has a page here', () => {
  const pages: readonly string[] = [...APART_APPS, ...SHARED_APPS];
  for (const app of ONLY_IN_DEV) assert.ok(pages.includes(app), app);
});
