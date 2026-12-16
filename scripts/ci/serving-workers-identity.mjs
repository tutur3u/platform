const SHA = /^[a-f0-9]{40}$/u;
const MAIN = 'refs/remotes/origin/main';

/**
 * A build on refs/tags/release/<app>/<sha12> reports that tag name as its
 * refName. The name is accepted only for the run that publishes that app at
 * that SHA from that tag: a workflow_dispatch independent release, whose
 * admission already resolved the tag and its main reachability through the
 * GitHub API, and whose checkout still has the source on origin/main.
 */
function releaseTagBuild(
  refName,
  { app, sha, ref, event, admitted, isAncestor }
) {
  if (typeof app !== 'string' || !SHA.test(sha ?? '')) return false;
  const tagName = `release/${app}/${sha.slice(0, 12)}`;
  return (
    refName === tagName &&
    ref === `refs/tags/${tagName}` &&
    event === 'workflow_dispatch' &&
    admitted === true &&
    typeof isAncestor === 'function' &&
    isAncestor(sha, MAIN) === true
  );
}

/**
 * A candidate's build-info must name a production build: a build without the
 * PLATFORM_BUILD_* environment reports environment/refName "local".
 */
export function buildIdentityProblem(body, release = {}) {
  let info;
  try {
    info = JSON.parse(body);
  } catch {
    return 'build-info is not JSON';
  }
  if (info.environment !== undefined && info.environment !== 'production')
    return `build-info environment is ${info.environment}, not production`;
  if (
    info.refName !== undefined &&
    !['production', 'main'].includes(info.refName) &&
    !releaseTagBuild(info.refName, release)
  )
    return `build-info refName is ${info.refName}`;
  return undefined;
}

/** The workflow run a publication receipt names. */
export function publicationRun(env) {
  return {
    id: env.GITHUB_RUN_ID || null,
    attempt: env.GITHUB_RUN_ATTEMPT || null,
    event: env.GITHUB_EVENT_NAME || null,
    ref: env.GITHUB_REF || null,
  };
}
