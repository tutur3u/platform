import assert from 'node:assert/strict';
import test from 'node:test';
import { engineUrl, recipient, verify } from './ci-transport.mjs';

test('engine requires a direct HTTPS endpoint without user information', () => {
  const url = 'https://example.invalid/object';
  assert.equal(engineUrl(url).href, url);
  for (const other of [
    undefined,
    'bad',
    url + '#fragment',
    'https://user@example.invalid/file',
    url.replace('https:', 'http:'),
  ])
    assert.throws(() => engineUrl(other), /Unapproved/u);
});

test('reject additional or non-native recipients', () => {
  const one = 'age1' + 'a'.repeat(58);
  assert.equal(recipient('# public\n' + one + '\n'), one);
  for (const value of [
    '',
    one + '\n' + one,
    'ssh-rsa example',
    'age-plugin-test',
  ])
    assert.throws(() => recipient(value), /one native/u);
});

test('both size and digest must match before unpacking', () => {
  const digest = 'a'.repeat(64);
  verify(123, digest, '123', digest);
  for (const [size, hash] of [
    ['124', digest],
    ['123', 'b'.repeat(64)],
    ['123', ''],
    ['', digest],
  ])
    assert.throws(() => verify(123, digest, size, hash), /Unexpected archive/u);
});
