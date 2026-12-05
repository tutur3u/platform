import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isResearchLocale,
  ownsResearchPath,
  researchLoginDestination,
  safeResearchReturnPath,
} from './routing.ts';

for (const [path, owned] of [
  ['/research', true],
  ['/research/', true],
  ['/research/en/internal/lumen/home', true],
  ['/researcher', false],
  ['/research-old', false],
  ['/', false],
  ['/en/research', false],
] as const) {
  test(`mount ownership for ${path}`, () =>
    assert.equal(ownsResearchPath(path), owned));
}

for (const [next, expected] of [
  [
    '/research/vi/internal/lumen/review?x=1&x=2',
    '/research/vi/internal/lumen/review?x=1&x=2',
  ],
  ['/research', '/research'],
  ['//evil.example/research', '/research'],
  ['https://evil.example/research', '/research'],
  ['/research/../admin', '/research'],
  ['/research\\..\\admin', '/research'],
  ['/research/login', '/research'],
  ['/tasks/internal', '/research'],
  [null, '/research'],
] as const) {
  test(`return path ${String(next)}`, () =>
    assert.equal(safeResearchReturnPath(next), expected));
}

test('sign-in goes through central login and verify-token', () => {
  const login = researchLoginDestination('/research/en/internal');
  assert.equal(login.origin, 'https://tuturuuu.com');
  assert.equal(login.pathname, '/login');
  const verify = new URL(login.searchParams.get('returnUrl') ?? '');
  assert.equal(verify.origin, 'https://tuturuuu.com');
  assert.equal(verify.pathname, '/verify-token');
  assert.equal(verify.searchParams.get('nextUrl'), '/research/en/internal');
});

test('only en and vi are locales', () => {
  assert.equal(isResearchLocale('en'), true);
  assert.equal(isResearchLocale('vi'), true);
  assert.equal(isResearchLocale('fr'), false);
  assert.equal(isResearchLocale('internal'), false);
});
