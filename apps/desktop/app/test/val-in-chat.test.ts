import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inChat } from '../src/main/val/in-chat.ts';

test('only Tuturuuu (Dev) lets Chat ask Val', () => {
  const val = {};
  assert.equal(inChat(val, 'dev').val, val);
  for (const channel of ['stable', 'nightly', 'canary'] as const)
    assert.ok(!('val' in inChat(val, channel)), channel);
});

test('Chat gets Val by this rule alone', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../src/main/val/${path}`, import.meta.url), 'utf8');
  const text = read('account.ts');
  assert.equal(text.split('actions.chat').length, 2);
  assert.ok(text.includes('chat: { kept, ...inChat(actions.chat, channel) },'));
  // The app itself names no channel, so the one of its build counts.
  assert.ok(text.includes('channel: Channel = CHANNEL\n'));
  const main = readFileSync(
    new URL('../src/main/main.ts', import.meta.url),
    'utf8'
  );
  const [, call = ''] = main.split('} = accountServices(');
  assert.match(call, /^[\s\S]*?tell: tellPages,\n {4}\}\)\n {2}\);/u);
});
