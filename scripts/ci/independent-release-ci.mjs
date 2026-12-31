import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  EQUIVALENT_WORKFLOWS,
  equivalentAncestors,
  equivalentCandidates,
  externalReferences,
  readWorkspaceManifests,
  runExecuted,
  workspaceClosure,
} from './release-relevant-ci.mjs';
import { testEvidence } from './queue-test-proof.mjs';
import { vitestReleaseInput } from './vitest-release-inputs.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
const MAX_TAG_PEEL = 3;

export const RELEASE_TAG_REF =
  /^refs\/tags\/release\/([a-z0-9][a-z0-9-]{0,63})\/([a-f0-9]{12})$/u;

export function parseReleaseTagRef(ref) {
  const match = RELEASE_TAG_REF.exec(String(ref ?? ''));
  if (!match) return null;
  const [, scope, sha12] = match;
  return { scope, sha12, tagName: `release/${scope}/${sha12}` };
}

export function isAllowedReleaseDispatchRef(ref) {
  return ref === 'refs/heads/main' || parseReleaseTagRef(ref) !== null;
}

export function resolveReleaseTagCommit(tagName, expectedRef, gh = githubApi) {
  const ref = gh(['api', `repos/${REPOSITORY}/git/ref/tags/${tagName}`]);
  assert.equal(ref?.ref, expectedRef, 'Cannot read release tag ref');
  let object = ref?.object;
  for (let hop = 0; hop < MAX_TAG_PEEL; hop++) {
    if (object?.type === 'commit' && SHA.test(object?.sha ?? '')) {
      return object.sha;
    }
    assert.ok(
      object?.type === 'tag' && SHA.test(object?.sha ?? ''),
      'Release tag object is invalid'
    );
    const peeled = gh(['api', `repos/${REPOSITORY}/git/tags/${object.sha}`]);
    object = peeled?.object;
  }
  assert.fail('Release tag peel depth exceeded');
}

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

/** Newest run and attempt of a main push at `source`, as release admission reads it. */
export function latestRun(payload, source) {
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

/** Whether a run's current attempt completed successfully. */
export function succeeded(run) {
  return (
    RUN_ID.test(String(run?.id)) &&
    RUN_ID.test(String(run?.run_attempt)) &&
    run.status === 'completed' &&
    run.conclusion === 'success'
  );
}

function childOfHead(commit, head) {
  const parents = commit?.parents;
  if (parents === undefined) return false;
  return !Array.isArray(parents) || parents.some((p) => p?.sha === head);
}

/**
 * Validates a GitHub compare summary (`?per_page=1&page=2`) proving `base`
 * equals or is an ancestor of `head`. Fails closed on diverged, behind,
 * malformed, or error payloads.
 */
export function assertGitHubCompareAncestor(
  data,
  base,
  head,
  message = 'Commit is not reachable from refs/heads/main'
) {
  assert.match(base ?? '', SHA, 'Invalid base SHA');
  assert.match(head ?? '', SHA, 'Invalid head SHA');
  assert.ok(
    data && typeof data === 'object' && !Array.isArray(data),
    `${message}: invalid compare response`
  );
  assert.ok(
    !('message' in data) && !('errors' in data) && !('error' in data),
    `${message}: compare API error`
  );
  const {
    status,
    ahead_by: ahead,
    behind_by: behind,
    total_commits: total,
    files,
    commits,
  } = data;
  assert.ok(
    Number.isSafeInteger(ahead) &&
      ahead >= 0 &&
      Number.isSafeInteger(behind) &&
      behind === 0 &&
      total === ahead,
    message
  );
  const expected = base === head ? 'identical' : 'ahead';
  assert.ok(status === expected && (base === head) === (ahead === 0), message);
  const merge = data.merge_base_commit?.sha;
  assert.ok(
    data.base_commit?.sha === base &&
      merge === base &&
      !childOfHead(data.merge_base_commit, head),
    message
  );
  assert.ok(
    files === undefined || (Array.isArray(files) && files.length === 0),
    `${message}: unexpected file list`
  );
  assert.ok(
    Array.isArray(commits) && commits.length === Number(total > 1),
    `${message}: invalid commit page`
  );
  if (commits.length === 1) {
    const sha = commits[0]?.sha;
    assert.ok(
      typeof sha === 'string' &&
        SHA.test(sha) &&
        sha !== base &&
        sha !== merge &&
        !childOfHead(commits[0], head) &&
        (total === 2 ? sha === head : sha !== head),
      `${message}: invalid commit page entry`
    );
  }
}

export function assertGitHubAncestor(
  base,
  head,
  gh = githubApi,
  message = 'Commit is not reachable from refs/heads/main'
) {
  assert.match(base ?? '', SHA, 'Invalid base SHA');
  assert.match(head ?? '', SHA, 'Invalid head SHA');
  if (base === head) return;
  const data = gh([
    'api',
    `repos/${REPOSITORY}/compare/${base}...${head}?per_page=1&page=2`,
  ]);
  assertGitHubCompareAncestor(data, base, head, message);
}

/**
 * Refuses release when a recorded current production SHA is not an ancestor of
 * or equal to `source`, preventing downgrades over a newer release.
 */
export function assertNoNewerRelease({ source, currentSha, gh = githubApi }) {
  assert.match(source ?? '', SHA, 'Release requires a full Git SHA');
  if (currentSha === undefined || currentSha === null) {
    return;
  }
  assert.match(currentSha, SHA, 'Current production SHA is invalid');
  assertGitHubAncestor(
    currentSha,
    source,
    gh,
    'A newer release is already current'
  );
}

function mainPinStatePath(env) {
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    !env.RUNNER_TEMP ||
    !RUN_ID.test(String(env.GITHUB_RUN_ID ?? '')) ||
    !RUN_ID.test(String(env.GITHUB_RUN_ATTEMPT ?? ''))
  ) {
    return null;
  }
  return join(
    env.RUNNER_TEMP,
    `main-dispatch-pin-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}.sha`
  );
}

export function readObservedMainHeads(env) {
  const heads = [];
  if (
    env.OBSERVED_MAIN_HEAD !== undefined &&
    env.OBSERVED_MAIN_HEAD !== null &&
    env.OBSERVED_MAIN_HEAD !== ''
  ) {
    const carried = String(env.OBSERVED_MAIN_HEAD).trim();
    assert.match(carried, SHA, 'Recorded main head is invalid');
    heads.push(carried);
  }
  const path = mainPinStatePath(env);
  if (path && existsSync(path)) {
    const recorded = readFileSync(path, 'utf8').trim();
    assert.match(recorded, SHA, 'Recorded main head is invalid');
    if (!heads.includes(recorded)) heads.push(recorded);
  }
  return heads;
}

export function readObservedMainHead(env) {
  return readObservedMainHeads(env).at(-1) ?? null;
}

export function writeObservedMainHead(env, mainHead) {
  assert.match(mainHead ?? '', SHA, 'Invalid main head');
  const path = mainPinStatePath(env);
  if (!path) return;
  writeFileSync(path, `${mainHead}\n`, { mode: 0o600 });
}

export function writeMainHeadOutput(
  mainHead,
  outputPath = process.env.GITHUB_OUTPUT
) {
  assert.match(mainHead ?? '', SHA, 'Invalid main head');
  if (!outputPath) return;
  appendFileSync(outputPath, `main_head=${mainHead}\n`);
}

export function requireMainDispatchPin(
  env,
  source,
  gh = githubApi,
  { head, git, previousMainHead, currentSha, expectedScope } = {}
) {
  assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  const tag = parseReleaseTagRef(env.GITHUB_REF);
  assert.ok(
    env.GITHUB_REF === 'refs/heads/main' || tag !== null,
    'Release dispatch requires refs/heads/main or refs/tags/release/<app>/<sha12>'
  );
  assert.match(source ?? '', SHA);
  assert.equal(source, env.GITHUB_SHA, 'Source differs from the main dispatch');
  if (tag) {
    assert.ok(
      source.startsWith(tag.sha12),
      'Release tag SHA prefix differs from source'
    );
    assert.ok(
      expectedScope && expectedScope !== 'all',
      'Release tag dispatch requires a concrete expectedScope'
    );
    assert.equal(
      tag.scope,
      expectedScope,
      `Release tag scope '${tag.scope}' does not match '${expectedScope}'`
    );
    const tagCommit = resolveReleaseTagCommit(tag.tagName, env.GITHUB_REF, gh);
    assert.equal(tagCommit, source, 'Release tag commit differs from source');
  }
  if (head !== undefined) {
    assert.equal(head, source, 'Checkout differs from the main dispatch');
  } else if (git !== undefined || env.GITHUB_ACTIONS === 'true') {
    const actualHead = (git ?? repositoryGit)(['rev-parse', 'HEAD']).trim();
    assert.equal(actualHead, source, 'Checkout differs from the main dispatch');
  }
  const ref = gh(['api', `repos/${REPOSITORY}/git/ref/heads/main`]);
  assert.ok(
    ref?.ref === 'refs/heads/main' && SHA.test(ref?.object?.sha ?? ''),
    'Cannot read refs/heads/main'
  );
  const mainHead = ref.object.sha;
  assertGitHubAncestor(
    source,
    mainHead,
    gh,
    'Source is not reachable from refs/heads/main'
  );
  const priors = new Set(readObservedMainHeads(env));
  if (previousMainHead) {
    assert.match(previousMainHead, SHA, 'Recorded main head is invalid');
    priors.add(previousMainHead);
  }
  for (const prior of priors) {
    assertGitHubAncestor(
      prior,
      mainHead,
      gh,
      'Main was rewritten after dispatch'
    );
  }
  writeObservedMainHead(env, mainHead);
  if (currentSha !== undefined) {
    assertNoNewerRelease({ source, currentSha, gh });
  }
  return { source, mainHead };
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
    const isTest = workflow === 'turbo-unit-tests.yaml';
    const recorded = (run, sha) => {
      const waiting = isTest && run !== undefined && run.status !== 'completed';
      if (!succeeded(run) && !waiting) return false;
      const own = gh([
        'api',
        `${api}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
      ]);
      const tested = testEvidence(run, own, (path) =>
        gh(['api', `repos/${REPOSITORY}/${path}`])
      );
      if (!succeeded(tested.run)) return false;
      const { jobs } = tested.payload;
      if (!runExecuted(workflow, { jobs })) return false;
      if (isTest) {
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
          !(
            succeeded(current) ||
            (waiting && current?.status !== 'completed')
          ) ||
          current?.id !== run.id ||
          current.run_attempt !== run.run_attempt
        ) {
          return false;
        }
      }
      evidence[workflow] = { source: sha, id: tested.run.id };
      return true;
    };
    if (recorded(exact(workflow, source), source)) continue;

    closure ??= workspaceClosure(appDir, readWorkspaceManifests(git, source));
    references ??= externalReferences(git, source, closure);
    vitestInput ??= vitestReleaseInput(git, source);
    assert.ok(
      !isTest || vitestInput.bounded,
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
