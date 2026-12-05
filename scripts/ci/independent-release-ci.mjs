import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  EQUIVALENT_WORKFLOWS,
  equivalentAncestors,
  equivalentCandidates,
  externalReferences,
  readWorkspaceManifests,
  runExecuted,
  workspaceClosure,
} from './release-relevant-ci.mjs';
import { vitestReleaseInput } from './vitest-release-inputs.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;

// Shared CI can run helpers outside each app closure. A change to any
// workflow, action, script or base config requires an exact-source run.
const sharedCiInput = (file) =>
  file.startsWith('.github/') ||
  file.startsWith('scripts/') ||
  file.startsWith('packages/typescript-config/') ||
  /^packages\/meet-core\/ci-test-(?:durations\.json|sequencer\.mjs)$/u.test(
    file
  ) ||
  /(^|\/)tsconfig[^/]*\.json$/u.test(file) ||
  /(^|\/)(?:\.?oxlint|\.?oxfmt|oxc|\.?biome)/u.test(file) ||
  /(^|\/)(?:vitest(?:\.[^/]+)?\.(?:config|workspace|setup)|vitest[-.]setup|setupTests|globalSetup|test-setup|(?:test|tests)\/setup(?:\.[^/]+)?)\.(?:[cm]?[jt]sx?|jsonc?)$/iu.test(
    file
  );

// Node's 1 MiB default stdout buffer fails with ENOBUFS on large git and
// GitHub API payloads, such as a compare between distant commits.
const OUTPUT_BUFFER = 64 * 1024 * 1024;

const repositoryGit = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: OUTPUT_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

export const githubApi = (args, exec = execFileSync) =>
  JSON.parse(
    exec('gh', args, {
      encoding: 'utf8',
      maxBuffer: OUTPUT_BUFFER,
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        GH_TOKEN: process.env.GH_TOKEN || process.env.GITHUB_TOKEN,
      },
    })
  );

function latestRun(payload, source) {
  assert.ok(Array.isArray(payload?.workflow_runs), 'Invalid workflow response');
  return payload.workflow_runs
    .filter(
      (run) =>
        run.head_sha === source &&
        run.head_branch === 'main' &&
        run.event === 'push' &&
        run.repository?.full_name === REPOSITORY &&
        run.head_repository?.full_name === REPOSITORY
    )
    .sort(
      (a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt
    )
    .at(0);
}

function succeeded(run) {
  return (
    RUN_ID.test(String(run?.id)) &&
    RUN_ID.test(String(run?.run_attempt)) &&
    run.status === 'completed' &&
    run.conclusion === 'success'
  );
}

export function requireMainDispatchPin(env, source, gh = githubApi) {
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.match(source ?? '', SHA);
  assert.equal(source, env.GITHUB_SHA, 'Source differs from the main dispatch');
  const ref = gh(['api', `repos/${REPOSITORY}/git/ref/heads/main`]);
  assert.ok(
    ref.ref === 'refs/heads/main' && ref.object?.sha === source,
    'Main advanced after dispatch'
  );
}

/** Security must pass for the source itself. Shared checks may use unchanged app inputs. */
export function requireAppReleaseCi({
  appDir,
  source,
  gh = githubApi,
  git = repositoryGit,
}) {
  assert.match(source ?? '', SHA, 'Release requires a full Git SHA');
  const api = `repos/${REPOSITORY}/actions`;
  const query = (workflow, params) =>
    gh(['api', `${api}/workflows/${workflow}/runs?${params}`]);
  const exact = (workflow, sha) =>
    latestRun(query(workflow, `head_sha=${sha}&per_page=100`), sha);
  const security = exact('security-checks.yaml', source);
  assert.ok(succeeded(security), 'Security Checks must pass on the source SHA');
  const evidence = { 'security-checks.yaml': { source, id: security.id } };
  let closure;
  let references;
  let vitestInput;
  for (const workflow of EQUIVALENT_WORKFLOWS) {
    const recorded = (run, sha) => {
      if (!succeeded(run)) return false;
      const { jobs } = gh([
        'api',
        `${api}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
      ]);
      if (!runExecuted(workflow, { jobs })) return false;
      if (workflow === 'turbo-unit-tests.yaml') {
        if (
          !jobs.some(
            (job) =>
              job.name === 'Run tests and collect coverage' &&
              job.status === 'completed' &&
              job.conclusion === 'success'
          )
        ) {
          return false;
        }
        const current = exact(workflow, sha);
        if (
          !succeeded(current) ||
          current.id !== run.id ||
          current.run_attempt !== run.run_attempt
        ) {
          return false;
        }
      }
      evidence[workflow] = { source: sha, id: run.id };
      return true;
    };
    if (recorded(exact(workflow, source), source)) continue;

    closure ??= workspaceClosure(appDir, readWorkspaceManifests(git, source));
    references ??= externalReferences(git, source, closure);
    vitestInput ??= vitestReleaseInput(git, source);
    assert.ok(
      workflow !== 'turbo-unit-tests.yaml' || vitestInput.bounded,
      'Exact-source Test evidence is required when Vitest setup inputs cannot be bounded'
    );
    const candidates = equivalentCandidates(
      query(workflow, 'branch=main&event=push&status=success&per_page=40'),
      source
    );
    const ancestors = equivalentAncestors({
      candidates,
      closure,
      git,
      references,
      source,
      workflow,
    });
    assert.ok(
      ancestors.some(({ sha }) => {
        const changed = git([
          'diff',
          '-z',
          '--name-only',
          '--no-renames',
          sha,
          source,
        ]);
        return (
          !changed
            .split('\0')
            .filter(Boolean)
            .some((file) => sharedCiInput(file) || vitestInput.matches(file)) &&
          recorded(exact(workflow, sha), sha)
        );
      }),
      `No passing ${workflow} evidence for the app release source`
    );
  }
  return evidence;
}
