// The Tasks side of the GH-446 rollback floor (rollback-floor-guard.mjs,
// Desk e E195(3), GH-1655). The pre-image is the version the run recorded as
// previous, and its source is the SHA it recorded for it. Ancestry comes from
// GitHub's compare; the version detail from the Tasks Cloudflare credential.
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';
import { assertRollbackAllowed } from './rollback-floor-guard.mjs';

const split = (versions = []) =>
  JSON.stringify(
    versions
      .map(({ version_id, percentage }) => [version_id, percentage])
      .sort()
  );

/**
 * True when `active` is exactly this run's preview: the recorded previous
 * version at 100% and the candidate at 0%. Restoring that only unstages.
 */
export function isOwnTasksPreview(active, receipt) {
  return (
    split(active?.versions) ===
    split([
      { version_id: receipt.previousVersion, percentage: 100 },
      { version_id: receipt.candidateVersion, percentage: 0 },
    ])
  );
}

/**
 * Resolves when the rollback may write; throws RollbackRefusedError
 * otherwise. Only a restore over this run's own 0% preview skips the checks.
 */
export async function guardTasksRollback({
  active,
  receipt,
  env,
  readVersion,
  fetcher = fetch,
}) {
  if (isOwnTasksPreview(active, receipt)) return;
  await assertRollbackAllowed({
    sourceSha: receipt.previousSha,
    versionId: receipt.previousVersion,
    isDescendant: async (base, head) => {
      const comparison = await readGitHubCompare(
        compareUrl(env.GITHUB_REPOSITORY, base, head),
        { token: env.GH_TOKEN, fetcher }
      );
      return ['ahead', 'identical'].includes(comparison.status);
    },
    readVersion,
  });
}
