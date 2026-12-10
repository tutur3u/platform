/**
 * The approved workspace provider key (BYOK) rollout. The runtime gate in
 * ./ai-provider-protocol.ts and the CI check in
 * scripts/ci/ai-byok-cohort.mjs both read it from here.
 *
 * CI loads this file with plain Node before dependencies are installed, so it
 * must stay free of imports.
 */
export const AI_BYOK_APPROVAL: Readonly<{
  cohortSha256: string;
  cohortSize: number;
  expiresAt: string;
}> = {
  // SHA-256 of the normalized workspace ids joined with commas. The ids stay
  // in deployment configuration.
  cohortSha256:
    '83454948f8e439837e0435621c0de7fabae1a05182df7c4340f27bed7ddfe53d',
  cohortSize: 2,
  // 12 December 2026, 18:00 ICT.
  expiresAt: '2026-12-12T11:00:00Z',
};

/** The form of a configured allowlist that is counted and hashed. */
export function normalizeAiByokCohort(allowlist: string): string[] {
  return allowlist
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .sort();
}
