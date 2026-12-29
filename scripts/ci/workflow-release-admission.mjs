import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  assertGitHubAncestor,
  githubApi,
  latestRun,
  readObservedMainHeads,
  requireAppReleaseCi,
  requireMainDispatchPin,
  writeMainHeadOutput,
  writeObservedMainHead,
} from './independent-release-ci.mjs';
import { freshReleaseRead, requirePinnedSource } from './pinned-source.mjs';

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
 * refs/heads/main and requiring passing release CI for appDir.
 */
export function admitWorkflowRelease({
  appDir,
  env = process.env,
  allowWorkflowRun = false,
  pinOnly = false,
  requireExplicitSource = false,
  gh = appDir === 'apps/mobile' && env.PIN_MOBILE === 'true'
    ? freshReleaseRead
    : githubApi,
  git = repositoryGit,
  head,
} = {}) {
  assert.match(appDir ?? '', APP_DIR, 'Invalid app directory');
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  let source;
  let mainHead;

  if (appDir === 'apps/mobile' && env.PIN_MOBILE === 'true') {
    assert.equal(env.GITHUB_REF, 'refs/heads/main');
    assert.equal(eventName, 'workflow_dispatch');
    assert.equal(env.GITHUB_REPOSITORY, REPOSITORY);
    source = env.SOURCE_SHA;
    assert.match(source ?? '', SHA, 'Mobile releases require source_sha');
    const dispatch = env.GITHUB_SHA;
    assert.equal(head ?? git(['rev-parse', 'HEAD']).trim(), dispatch);
    const evidence = requirePinnedSource({
      app: 'mobile',
      source,
      dispatch,
      gh,
    });
    mainHead = evidence.mainHead;
    for (const prior of readObservedMainHeads(env)) {
      assertGitHubAncestor(
        prior,
        mainHead,
        gh,
        'Main was rewritten after admission'
      );
    }
    writeObservedMainHead(env, mainHead);
    writeMainHeadOutput(mainHead, env.GITHUB_OUTPUT);
    return { appDir, source, mainHead, evidence };
  }

  if (eventName === 'workflow_dispatch') {
    const requested = (env.SOURCE_SHA ?? '').trim();
    source = requireExplicitSource ? requested : requested || env.GITHUB_SHA;
    ({ mainHead } = requireMainDispatchPin(env, source, gh, { head, git }));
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
  for (const arg of argv) {
    if (arg === '--allow-workflow-run') allowWorkflowRun = true;
    else if (arg === '--pin-only') pinOnly = true;
    else if (arg === '--require-explicit-source') requireExplicitSource = true;
    else if (!arg.startsWith('-') && !appDir) appDir = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { appDir, allowWorkflowRun, pinOnly, requireExplicitSource };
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
