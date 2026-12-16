import assert from 'node:assert/strict';
import {
  assertGitHubAncestor,
  readObservedMainHead,
  writeObservedMainHead,
} from './independent-release-ci.mjs';
import { assertSha } from './web-vinext-sealed-artifact.mjs';
import { ghCli } from './web-vinext-sealed-provenance.mjs';

const REPO = 'repos/tutur3u/platform';

/**
 * Verifies the release branch pin before downloading or publishing a sealed
 * Web Vinext artifact.
 *
 * - `production` requires exact tip equality (`refs/heads/production === sha`).
 * - `main` requires `sha` to be reachable from `refs/heads/main`, refuses
 *   non-fast-forward rewrites relative to any previously observed `main` head,
 *   and refuses downgrades relative to any supplied live family SHA.
 */
export function assertPublishRef(
  sha,
  branch,
  gh = ghCli,
  { liveShas = [], env = process.env, previousMainHead } = {}
) {
  assertSha(sha);
  assert.ok(
    branch === 'main' || branch === 'production',
    'Unexpected release branch'
  );
  const path = `refs/heads/${branch}`;
  const ref = gh(['api', `${REPO}/git/ref/heads/${branch}`]);
  assert.ok(
    ref?.ref === path && ref?.object?.type === 'commit',
    `Release branch ${branch} does not resolve to a commit`
  );
  const branchHead = ref.object.sha;
  assertSha(branchHead);
  if (branch === 'production') {
    assert.equal(
      branchHead,
      sha,
      'Release branch production does not resolve to the requested commit'
    );
    return { sha, branchHead };
  }
  assertGitHubAncestor(
    sha,
    branchHead,
    gh,
    'Release branch main does not contain the requested commit'
  );
  for (const prior of new Set(
    [previousMainHead, readObservedMainHead(env)].filter(Boolean)
  )) {
    assertSha(prior);
    assertGitHubAncestor(
      prior,
      branchHead,
      gh,
      'Main was rewritten after dispatch'
    );
  }
  writeObservedMainHead(env, branchHead);
  for (const liveSha of new Set(liveShas)) {
    assertSha(liveSha);
    assertGitHubAncestor(
      liveSha,
      sha,
      gh,
      'Candidate is older than or divergent from the live family SHA'
    );
  }
  return { sha, branchHead };
}
