import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const APPROVED_COHORT_SIZE = 2;
export const APPROVED_COHORT_SHA256 =
  '83454948f8e439837e0435621c0de7fabae1a05182df7c4340f27bed7ddfe53d';
export const APPROVED_EXPIRY = '2026-12-12T11:00:00Z';

export function checkAiByokCohort(
  env,
  now = Date.now(),
  approved = {
    expiry: APPROVED_EXPIRY,
    sha256: APPROVED_COHORT_SHA256,
    size: APPROVED_COHORT_SIZE,
  }
) {
  if (env.AI_BYOK_ENABLED !== 'true') return;
  const cohort = (env.AI_BYOK_WORKSPACE_ALLOWLIST ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .sort();
  assert.ok(
    cohort.length === approved.size &&
      createHash('sha256').update(cohort.join(',')).digest('hex') ===
        approved.sha256,
    'Workspace key rollout does not match the approved cohort'
  );
  assert.ok(
    env.AI_BYOK_ALLOWLIST_EXPIRES_AT === approved.expiry &&
      now < Date.parse(approved.expiry),
    'Workspace key rollout approval is missing or expired'
  );
}
