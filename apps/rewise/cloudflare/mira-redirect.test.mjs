import assert from 'node:assert/strict';
import test from 'node:test';
import { assertMiraRedirect, MIRA_HOME } from './mira-redirect.mjs';

test('accepts a permanent redirect to Mira on Web', () => {
  assertMiraRedirect({ status: 308, location: MIRA_HOME });
  assertMiraRedirect(
    { status: 308, location: 'https://tuturuuu.com/vi/mira' },
    'https://tuturuuu.com/vi/mira'
  );
});

test('rejects another destination, a temporary redirect or a page', () => {
  for (const location of [
    'https://tuturuuu.com/login',
    'https://rewise.tuturuuu.com/mira',
    'http://tuturuuu.com/mira',
    'https://user@tuturuuu.com/mira',
    'https://tuturuuu.com/mira?returnUrl=https%3A%2F%2Fevil.example',
    'https://tuturuuu.com/vi/mira',
  ]) {
    assert.throws(() => assertMiraRedirect({ status: 308, location }));
  }
  for (const status of [200, 301, 307, 401, 500]) {
    assert.throws(() => assertMiraRedirect({ status, location: MIRA_HOME }));
  }
  assert.throws(() => assertMiraRedirect({ status: 308, location: '' }));
});
