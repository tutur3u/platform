import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
// The runtime gate reads the same pin. Node strips the types, so this loads
// before dependencies are installed.
import {
  AI_BYOK_APPROVAL,
  normalizeAiByokCohort,
} from '../../packages/utils/src/workspace-secrets/ai-byok-approval.ts';

export const COHORT_MESSAGE =
  'Workspace key rollout does not match the approved cohort';
export const EXPIRY_MESSAGE =
  'Workspace key rollout approval is missing or expired';

export function checkAiByokCohort(
  env,
  now = Date.now(),
  approved = AI_BYOK_APPROVAL
) {
  if (env.AI_BYOK_ENABLED !== 'true') return;
  const cohort = normalizeAiByokCohort(env.AI_BYOK_WORKSPACE_ALLOWLIST ?? '');
  assert.ok(
    cohort.length === approved.cohortSize &&
      createHash('sha256').update(cohort.join(',')).digest('hex') ===
        approved.cohortSha256,
    COHORT_MESSAGE
  );
  assert.ok(
    env.AI_BYOK_ALLOWLIST_EXPIRES_AT === approved.expiresAt &&
      now < Date.parse(approved.expiresAt),
    EXPIRY_MESSAGE
  );
}
