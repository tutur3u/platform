import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/chat';

const NOT_SENT = [
  'local_link_on',
  'local_link_unknown',
  'local_server_unknown',
  'local_proxy',
  'offline_lmstudio',
];
const words = (texts: Record<string, string>, code: string) =>
  texts[`chat.app.why.${code}`] ?? '';

test('Chat says why a model on this Mac was refused', () => {
  for (const code of NOT_SENT) {
    expect(words(en, code)).toMatch(/Nothing was sent|got nothing/);
    expect(words(vi, code)).toMatch(
      /Không có gì được gửi đi|không nhận được gì/
    );
  }
});

test('a stopped answer claims neither that the question was sent nor that it was not', () => {
  expect(words(en, 'reply_stopped')).toContain('stopped');
  expect(words(en, 'reply_stopped')).not.toMatch(/sent/i);
  expect(words(vi, 'reply_stopped')).toContain('dừng');
  expect(words(vi, 'reply_stopped')).not.toMatch(/gửi/i);
});
