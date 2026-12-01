import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

if (process.env.AI_BYOK_ENABLED === 'true') {
  const cohort = (process.env.AI_BYOK_WORKSPACE_ALLOWLIST ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .sort();
  assert.ok(
    cohort.length === 3 &&
      createHash('sha256').update(cohort.join(',')).digest('hex') ===
        'f95028f4ddab05223a6d26415729858d9f5f58819850bb0b2b33e267b427a141',
    'Workspace key rollout does not match the approved cohort'
  );
  const expiry = '2026-12-07T17:00:00Z';
  assert.ok(
    process.env.AI_BYOK_ALLOWLIST_EXPIRES_AT === expiry &&
      Date.now() < Date.parse(expiry),
    'Workspace key rollout approval is missing or expired'
  );
}
