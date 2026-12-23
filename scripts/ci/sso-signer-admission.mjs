import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import {
  assertGitHubAncestor,
  githubApi,
  requireAppReleaseCi,
} from './independent-release-ci.mjs';

// Admits a manual run of the signer's build, publish or fence workflow. It runs
// in a job without secrets, before the job that names the protected environment:
// GitHub creates a missing environment, without any protection, as soon as a job
// names it.
//
// Usage: node scripts/ci/sso-signer-admission.mjs build|publish|read|running|stopped
const REPOSITORY = 'tutur3u/platform';
const ENVIRONMENT = 'sso-signer-production';
const ACTIONS = ['build', 'publish', 'read', 'running', 'stopped'];
/** What can start signing, or change what signs. */
const GUARDED = ['publish', 'running'];
const SHA = /^[0-9a-f]{40}$/u;

function readEnvironment(gh) {
  let environment;
  try {
    environment = gh([
      'api',
      `repos/${REPOSITORY}/environments/${ENVIRONMENT}`,
    ]);
  } catch {
    // Reported below; the client's error can carry the whole request.
  }
  assert.equal(
    environment?.name,
    ENVIRONMENT,
    'The protected environment cannot be read; create it before this run'
  );
  return environment;
}

/** Only `main`, at least one required reviewer, and no way round for admins. */
export function assertSignerEnvironment(gh = githubApi) {
  const environment = readEnvironment(gh);
  const policy = environment.deployment_branch_policy;
  assert.ok(
    policy?.custom_branch_policies === true &&
      policy.protected_branches === false,
    'The protected environment needs a custom branch policy'
  );
  const { branch_policies: branches } = gh([
    'api',
    `repos/${REPOSITORY}/environments/${ENVIRONMENT}/deployment-branch-policies`,
  ]);
  assert.ok(
    branches?.length === 1 &&
      branches[0].name === 'main' &&
      branches[0].type === 'branch',
    'The protected environment must admit only the main branch'
  );
  assert.ok(
    environment.protection_rules?.some(
      ({ type, reviewers }) =>
        type === 'required_reviewers' && reviewers?.length > 0
    ),
    'The protected environment needs a required reviewer'
  );
  assert.equal(
    environment.can_admins_bypass,
    false,
    'The protected environment must not let administrators bypass it'
  );
}

/**
 * A publish and a start need a named commit on `main` with its required checks
 * green, in a run that was never repeated: a repeated run keeps its old commit.
 * A stop needs none of that, and no more of the environment than that it exists,
 * so neither a red check nor a changed setting can hold it up.
 */
export function admitSigner(
  action,
  env,
  { gh = githubApi, releaseCi = requireAppReleaseCi } = {}
) {
  assert.ok(ACTIONS.includes(action), 'Unknown action');
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY, 'Unexpected repository');
  assert.equal(
    env.GITHUB_EVENT_NAME,
    'workflow_dispatch',
    'Only a manual run is admitted'
  );
  assert.equal(
    env.GITHUB_REF,
    'refs/heads/main',
    'Nothing was done: start this run from main'
  );
  if (action === 'stopped') {
    readEnvironment(gh);
    return;
  }
  if (action !== 'build') assertSignerEnvironment(gh);
  if (action === 'read') return;

  const source = env.SOURCE_SHA;
  assert.match(source ?? '', SHA, 'Name the full commit in source_sha');
  const main = gh(['api', `repos/${REPOSITORY}/git/ref/heads/main`]);
  assert.ok(
    main?.ref === 'refs/heads/main' && SHA.test(main.object?.sha ?? ''),
    'The main branch cannot be read'
  );
  assertGitHubAncestor(
    source,
    main.object.sha,
    gh,
    'The commit is not on main'
  );
  if (!GUARDED.includes(action)) return;
  assert.equal(
    env.GITHUB_RUN_ATTEMPT,
    '1',
    'A repeated run is refused; start a new one'
  );
  releaseCi({ appDir: 'apps/sso-signer', source, gh });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    admitSigner(process.argv[2], process.env);
    console.log(`SSO signer run admitted: ${process.argv[2]}`);
  } catch (error) {
    const reason =
      error?.code === 'ERR_ASSERTION' && !error.generatedMessage
        ? error.message.split('\n')[0]
        : 'GitHub could not be read';
    console.error(`::error::SSO signer run refused: ${reason}`);
    process.exitCode = 1;
  }
}
