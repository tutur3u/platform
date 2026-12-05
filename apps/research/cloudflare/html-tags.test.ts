import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scriptOpenTags } from './html-tags.mjs';

test('script tags match in any letter case', () => {
  assert.deepEqual(
    scriptOpenTags(
      '<script nonce="n">a</script><SCRIPT nonce="n">b</SCRIPT><ScRiPt\n nonce="n">c</ScRiPt>'
    ),
    ['<script nonce="n">', '<SCRIPT nonce="n">', '<ScRiPt\n nonce="n">']
  );
});

test('a > inside a quoted attribute stays in the tag', () => {
  assert.deepEqual(
    scriptOpenTags(
      `<script data-a="x>y" nonce="n"></script><script data-b='p>q' nonce="m"></script>`
    ),
    [`<script data-a="x>y" nonce="n">`, `<script data-b='p>q' nonce="m">`]
  );
});

test('only script elements match', () => {
  assert.deepEqual(scriptOpenTags('<scripts><noscript><p>script</p>'), []);
  assert.deepEqual(scriptOpenTags('<script>'), ['<script>']);
});
