import assert from 'node:assert/strict';

export const MIRA_HOME = 'https://tuturuuu.com/mira';

/**
 * Every Rewise page answers a permanent redirect to Mira on Web
 * (`src/proxy.ts`), so a response must be exactly a 308 to `expected`.
 */
export function assertMiraRedirect({ status, location }, expected = MIRA_HOME) {
  assert.equal(status, 308, `Mira redirect status: ${status}`);
  const target = new URL(location);
  assert.equal(target.origin, 'https://tuturuuu.com');
  assert.equal(target.username, '');
  assert.equal(target.password, '');
  assert.equal(target.href, expected);
}
