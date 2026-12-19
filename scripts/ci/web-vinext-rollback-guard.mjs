// The web-vinext side of the GH-446 rollback floor (rollback-floor-guard.mjs,
// Desk e E195(3), E218c, GH-1656). Both automatic restores of a family's
// traffic ask it first: the publish-failure restore and the operator
// rollback. Ancestry comes from GitHub's compare, the version detail from the
// family's own Cloudflare read.
import assert from 'node:assert/strict';
import { compareUrl, readGitHubCompare } from './github-compare-summary.mjs';
import {
  assertRollbackAllowed,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import { assertSha } from './web-vinext-sealed-artifact.mjs';

const REPOSITORY = 'tutur3u/platform';

export async function assertLiveAncestor(
  live,
  source,
  { token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN, fetcher } = {}
) {
  assertSha(live);
  assertSha(source);
  assert.ok(token, 'GitHub credential required for Web source comparison');
  // A behind comparison of the source against the live SHA binds both SHAs:
  // the source as its base and the live SHA as its merge base.
  const url = compareUrl(REPOSITORY, source, live);
  const comparison = await readGitHubCompare(url, { token, fetcher });
  assert.ok(
    comparison.status === 'behind' || comparison.status === 'identical',
    'Candidate would replace a newer or divergent live source'
  );
}

/**
 * The guard both restores use: resolves when `versionId` of `family`, built
 * from `sourceSha`, may serve again; throws RollbackRefusedError otherwise.
 */
export function vinextRollbackGuard({ provider, token, fetcher }) {
  return ({ family, sourceSha, versionId }) =>
    assertRollbackAllowed({
      sourceSha,
      versionId,
      isDescendant: async (base, head) => {
        const comparison = await readGitHubCompare(
          compareUrl(REPOSITORY, base, head),
          { token, fetcher }
        );
        return ['ahead', 'identical'].includes(comparison.status);
      },
      readVersion: (id) => provider.version(family, id),
    });
}

const split = (versions = []) =>
  JSON.stringify(
    versions
      .map(({ version_id, percentage }) => [version_id, percentage])
      .sort()
  );

/**
 * True when the publish-failure restore may write. Restoring over exactly
 * this run's own 0% stage only unstages and skips the guard; any other split
 * asks it. A refusal marks the family `rollback-refused` and writes nothing.
 */
export async function vinextRestoreAllowed({
  state,
  current,
  stageShares,
  guard,
  status,
}) {
  const stage = Object.entries(stageShares).map(([version_id, percentage]) => ({
    version_id,
    percentage,
  }));
  if (split(current.versions) === split(stage)) return true;
  try {
    await guard({
      family: state.target.family,
      sourceSha: state.before.sha,
      versionId: state.before.version.id,
    });
    return true;
  } catch (error) {
    if (!(error instanceof RollbackRefusedError)) throw error;
    state.evidence.rollbackRefusal = error.message;
    status(state, 'rollback-refused');
    console.error(error.message);
    return false;
  }
}
