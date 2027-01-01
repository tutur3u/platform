import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  assertGitHubAncestor,
  githubApi,
  latestRun,
  parseReleaseTagRef,
  readObservedMainHeads,
  requireAppReleaseCi,
  requireMainDispatchPin,
  writeMainHeadOutput,
  writeObservedMainHead,
} from './independent-release-ci.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const APP_DIR = /^apps\/[a-z0-9-]+$/u;

const RELEASE_GATES = [
  ['security-checks.yaml', 'Security Checks'],
  ['type-check.yaml', 'TypeScript Type Check'],
  ['oxc-check.yaml', 'Oxc Check'],
  ['turbo-unit-tests.yaml', 'Test'],
];

/** Names the release gates whose latest main push run at source has not completed. */
export function runningReleaseGates(source, gh = githubApi) {
  return RELEASE_GATES.filter(([workflow]) => {
    const run = latestRun(
      gh([
        'api',
        `repos/${REPOSITORY}/actions/workflows/${workflow}/runs?head_sha=${source}&per_page=100`,
      ]),
      source
    );
    return run !== undefined && run.status !== 'completed';
  }).map(([, name]) => name);
}

// A dispatch can start before the push gates of its commit finish. Admission
// still refuses it; the refusal names the gates that are running so the
// operator dispatches again after they pass instead of treating it as a defect.
function requireReleaseCiOrReportRunning({ appDir, source, gh, git }) {
  try {
    return requireAppReleaseCi({ appDir, source, gh, git });
  } catch (error) {
    let running = [];
    try {
      running = runningReleaseGates(source, gh);
    } catch {
      throw error;
    }
    if (running.length === 0) throw error;
    throw new Error(
      `Release CI is still running at ${source}: ${running.join(', ')}. Dispatch again after it passes. (${error.message})`,
      { cause: error }
    );
  }
}

const repositoryGit = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/**
 * Admits a workflow run before any provider write by pinning the commit to
 * refs/heads/main and requiring passing release CI for appDir. With releaseTag
 * only a dispatch from refs/tags/release/<releaseTag>/<sha12> is admitted; its
 * commit may be older than the main head.
 */
export function admitWorkflowRelease({
  appDir,
  env = process.env,
  allowWorkflowRun = false,
  pinOnly = false,
  requireExplicitSource = false,
  sourceOnMain = false,
  releaseTag = '',
  gh = githubApi,
  git = repositoryGit,
  head,
} = {}) {
  assert.match(appDir ?? '', APP_DIR, 'Invalid app directory');
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  if (releaseTag) {
    assert.ok(!sourceOnMain, 'A release tag already names its commit');
    assert.ok(
      eventName === 'workflow_dispatch' &&
        parseReleaseTagRef(env.GITHUB_REF)?.scope === releaseTag,
      `Release requires a dispatch from refs/tags/release/${releaseTag}/<sha12>`
    );
  }
  let source;
  let mainHead;

  if (eventName === 'workflow_dispatch') {
    const requested = (env.SOURCE_SHA ?? '').trim();
    source = requireExplicitSource ? requested : requested || env.GITHUB_SHA;
    // With sourceOnMain the approved commit may be older than the main head the
    // run started from; it must be checked out and still be part of main.
    if (sourceOnMain) {
      assert.ok(requireExplicitSource, 'An older source must be explicit');
      assert.equal(
        env.GITHUB_REF,
        'refs/heads/main',
        'An older source requires a dispatch from refs/heads/main'
      );
    }
    ({ mainHead } = requireMainDispatchPin(
      sourceOnMain ? { ...env, GITHUB_SHA: source } : env,
      source,
      gh,
      { head, git, expectedScope: releaseTag || undefined }
    ));
  } else if (eventName === 'workflow_run' && allowWorkflowRun) {
    assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
    assert.equal(
      env.GITHUB_REF,
      'refs/heads/main',
      'Workflow-run release requires refs/heads/main'
    );
    source = (env.SOURCE_SHA ?? '').trim();
    assert.match(source, SHA, 'Workflow-run release requires a full Git SHA');
    const actualHead =
      head !== undefined ? head : git(['rev-parse', 'HEAD']).trim();
    assert.equal(actualHead, source, 'Checkout differs from the admitted SHA');
    const ref = gh(['api', `repos/${REPOSITORY}/git/ref/heads/main`]);
    assert.ok(
      ref?.ref === 'refs/heads/main' && SHA.test(ref?.object?.sha ?? ''),
      'Cannot read refs/heads/main'
    );
    mainHead = ref.object.sha;
    assertGitHubAncestor(
      source,
      mainHead,
      gh,
      'Source is not reachable from refs/heads/main'
    );
    for (const prior of readObservedMainHeads(env)) {
      assertGitHubAncestor(
        prior,
        mainHead,
        gh,
        'Main was rewritten after admission'
      );
    }
    writeObservedMainHead(env, mainHead);
  } else {
    assert.fail(`Disallowed release trigger: ${eventName || '(empty)'}`);
  }

  writeMainHeadOutput(mainHead, env.GITHUB_OUTPUT);
  const evidence = pinOnly
    ? null
    : requireReleaseCiOrReportRunning({ appDir, source, gh, git });
  return { appDir, source, mainHead, evidence };
}

function parseArgs(argv) {
  let appDir = '';
  let allowWorkflowRun = false;
  let pinOnly = false;
  let requireExplicitSource = false;
  let sourceOnMain = false;
  let releaseTag = '';
  for (const arg of argv) {
    const tag = /^--release-tag=([a-z0-9][a-z0-9-]{0,63})$/u.exec(arg);
    if (tag) releaseTag = tag[1];
    else if (arg === '--allow-workflow-run') allowWorkflowRun = true;
    else if (arg === '--pin-only') pinOnly = true;
    else if (arg === '--require-explicit-source') requireExplicitSource = true;
    else if (arg === '--source-on-main') sourceOnMain = true;
    else if (!arg.startsWith('-') && !appDir) appDir = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return {
    appDir,
    allowWorkflowRun,
    pinOnly,
    requireExplicitSource,
    sourceOnMain,
    releaseTag,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = admitWorkflowRelease(parseArgs(process.argv.slice(2)));
  console.log(
    `Admitted ${result.appDir} ${result.source} (main=${result.mainHead})`
  );
}
