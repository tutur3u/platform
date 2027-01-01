import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { githubApi } from './independent-release-ci.mjs';

const REPOSITORY = 'tutur3u/platform';
const WORKFLOW = 'learn-judge-staging.yaml';
const SHA = /^[a-f0-9]{40}$/u;
const IMAGE =
  /^registry\.cloudflare\.com\/[a-f0-9]{32}\/tuturuuu-playground@sha256:[a-f0-9]{64}$/u;

/** The title a staging run gets from its image input. */
export const stagingTitle = (image) => `Learn judge staging: ${image}`;

/** A run started from a tag reports the tag's name as its branch. */
export const releaseTag = (source) =>
  `release/learn-judge/${source.slice(0, 12)}`;

/**
 * Requires that staging accepted exactly this image digest with exactly the
 * commit being released, both started from its release tag. The run that
 * started last decides. It is green only when the hosted acceptance passed and
 * the staging judge was paused again. Release admission runs first: it proves
 * that the tag names a commit of main.
 */
export function requireStagingAcceptance({ image, source, gh = githubApi }) {
  assert.match(image ?? '', IMAGE, 'Invalid Playground image reference');
  assert.match(source ?? '', SHA, 'Invalid release commit');
  const payload = gh([
    'api',
    `repos/${REPOSITORY}/actions/workflows/${WORKFLOW}/runs?head_sha=${source}&event=workflow_dispatch&per_page=100`,
  ]);
  assert.ok(Array.isArray(payload?.workflow_runs), 'Invalid workflow response');
  const run = payload.workflow_runs
    .filter(
      (candidate) =>
        candidate.head_sha === source &&
        candidate.head_branch === releaseTag(source) &&
        candidate.display_title === stagingTitle(image) &&
        candidate.path?.split('@')[0] === `.github/workflows/${WORKFLOW}` &&
        candidate.event === 'workflow_dispatch' &&
        candidate.repository?.full_name === REPOSITORY &&
        candidate.head_repository?.full_name === REPOSITORY
    )
    // A repeated older run counts from its newest attempt.
    .sort((a, b) => Date.parse(b.run_started_at) - Date.parse(a.run_started_at))
    .at(0);
  assert.ok(run, 'No staging acceptance of this commit and image digest');
  assert.equal(
    `${run.status}/${run.conclusion}`,
    'completed/success',
    `The last staging acceptance isn't green (run ${run.id})`
  );
  return run.id;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const id = requireStagingAcceptance({
    image: process.env.PLAYGROUND_IMAGE,
    source: process.env.GITHUB_SHA,
  });
  console.log(`Staging accepted this commit and image digest in run ${id}`);
}
