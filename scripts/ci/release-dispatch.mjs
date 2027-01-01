// Release dispatch helper: starts an app's production publisher on a SHA the
// publisher will admit.
//
// A publisher dispatched on refs/heads/main binds its source to the main tip
// at dispatch time. With main moving every few minutes, that tip rarely has an
// exact-SHA Test verdict, so the plan step refuses it. This helper never
// dispatches on main. It first proves the requested SHA is a release tip (four
// gates green at that SHA and the publisher's admission accepts it), then
// either dispatches on the app's `release/<app>/<sha12>` tag, which pins the
// source, or reruns an earlier main dispatch whose source is that SHA. A tag
// start names the live commit it replaces (`--live`), which must be an ancestor
// of the SHA; the deploy coordinator checks both again and refuses the start if
// anything else has gone live since. The workflow at the SHA must run every job
// for that tag that it runs for main. A missing tag is created first. A rerun
// repeats the original inputs, which the runs API does not return, so it is
// offered only for workflows that publish exactly one catalog app. It prints
// the `gh` commands by default; `--execute` runs them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  assertNoNewerRelease,
  resolveReleaseTagCommit,
} from './independent-release-ci.mjs';
import {
  assertAllowedDispatchTarget,
  CATALOG_BY_APP,
  S2_OBSERVED_CURRENT_SHA_INPUT,
} from './main-follow-catalog.mjs';
import { releaseTagGaps, workflowsAt } from './release-tag-admission.mjs';
import {
  gateVerdicts,
  publisherAdmits,
  RELEASE_GATE_WORKFLOWS,
} from './release-tip.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
// Their workflows take no live commit, so only the main-follow driver can start
// them on a tag.
const DRIVER_ONLY_TAGS = new Set([
  'coordination',
  'cron-control',
  'devbox-control',
]);

/** The tag's commit, or null when the tag does not exist. */
function tagCommit(tagName, gh) {
  try {
    return resolveReleaseTagCommit(tagName, `refs/tags/${tagName}`, gh);
  } catch {
    return null;
  }
}

/** Catalog apps a workflow can publish. */
const appsPublishedBy = (workflow) =>
  Object.keys(CATALOG_BY_APP).filter(
    (app) => CATALOG_BY_APP[app].workflow === workflow
  );

const dispatchFields = (inputs) =>
  Object.entries(inputs).flatMap(([key, value]) => ['-f', `${key}=${value}`]);

/**
 * The single safe way to start `app`'s publisher at `sha`, or a refusal.
 * Refuses unless `sha` has all four gates green and the publisher's admission
 * accepts it. `live` is the commit the app serves now.
 */
export function planReleaseDispatch({
  app,
  sha,
  gh,
  live,
  rerunRunId,
  admits,
  readWorkflow = workflowsAt(sha, gh),
}) {
  assert.ok(
    live === undefined || rerunRunId === undefined,
    'Use either --live or --rerun: a rerun keeps its original live commit'
  );
  assert.ok(Object.hasOwn(CATALOG_BY_APP, app), `Not a catalog app: ${app}`);
  assert.match(sha ?? '', SHA, 'Release dispatch needs a full SHA');
  const { workflow, inputs } = CATALOG_BY_APP[app];
  const refuse = (reason) => ({ kind: 'refuse', app, sha, reason });

  const gates = gateVerdicts(sha, gh);
  const red = RELEASE_GATE_WORKFLOWS.filter((wf) => !gates[wf].green);
  if (red.length)
    return refuse(`gates not green at this SHA: ${red.join(', ')}`);
  try {
    (admits ?? publisherAdmits(gh))(app, sha);
  } catch (error) {
    return refuse(
      `publisher admission refuses this SHA: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const tagName = `release/${app}/${sha.slice(0, 12)}`;
  if (live !== undefined) {
    if (DRIVER_ONLY_TAGS.has(app)) {
      return refuse(`only the main-follow driver starts ${app} on a tag`);
    }
    assert.match(live, SHA, '--live needs the full SHA the app serves now');
    if (live === sha) return refuse('this SHA is already live');
    try {
      assertNoNewerRelease({ source: sha, currentSha: live, gh });
    } catch (error) {
      return refuse(
        `not newer than the live commit: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    let gaps;
    try {
      gaps = releaseTagGaps({
        app,
        sha,
        workflow,
        inputs: inputs(sha),
        readWorkflow,
      });
    } catch (error) {
      return refuse(
        `cannot check the workflow at this SHA: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    if (gaps.length) {
      return refuse(
        `the workflow at this SHA skips jobs on a release tag: ${gaps.join(', ')}`
      );
    }
    const tagged = tagCommit(tagName, gh);
    if (tagged !== null && tagged !== sha) {
      return refuse(`${tagName} exists at another commit`);
    }
    assertAllowedDispatchTarget({
      app,
      workflow,
      ref: `refs/tags/${tagName}`,
      sha,
    });
    return {
      kind: 'tag',
      app,
      sha,
      // GitHub refuses to create a tag that exists, so a failed lookup cannot
      // move one.
      ...(tagged === null && {
        createTag: [
          'api',
          `repos/${REPOSITORY}/git/refs`,
          '-f',
          `ref=refs/tags/${tagName}`,
          '-f',
          `sha=${sha}`,
        ],
      }),
      args: [
        'workflow',
        'run',
        workflow,
        '--repo',
        REPOSITORY,
        '--ref',
        `refs/tags/${tagName}`,
        ...dispatchFields({
          ...inputs(sha),
          [S2_OBSERVED_CURRENT_SHA_INPUT]: live,
        }),
      ],
    };
  }

  if (rerunRunId !== undefined) {
    assert.match(String(rerunRunId), RUN_ID, 'Invalid run id');
    if (appsPublishedBy(workflow).length !== 1) {
      return refuse(
        `${workflow} publishes several apps and the run does not record which ` +
          'one; pass --live to start on the release tag instead'
      );
    }
    const run = gh(['api', `repos/${REPOSITORY}/actions/runs/${rerunRunId}`]);
    const problems = [
      run?.path === `.github/workflows/${workflow}` || `not a ${workflow} run`,
      run?.event === 'workflow_dispatch' || 'not a dispatch',
      run?.head_branch === 'main' || 'not dispatched on main',
      run?.head_sha === sha || 'source is a different SHA',
      run?.repository?.full_name === REPOSITORY || 'foreign repository',
      run?.head_repository?.full_name === REPOSITORY ||
        'foreign head repository',
      run?.status === 'completed' || 'still running',
      run?.conclusion !== 'success' || 'already succeeded',
    ].filter((check) => check !== true);
    if (problems.length) {
      return refuse(
        `run ${rerunRunId} cannot be rerun: ${problems.join(', ')}`
      );
    }
    return {
      kind: 'rerun',
      app,
      sha,
      args: ['run', 'rerun', String(rerunRunId), '--repo', REPOSITORY],
    };
  }

  return refuse(
    'a main dispatch would bind the current main tip instead; pass --live ' +
      `<sha> to start on ${tagName}, or --rerun <run id> to repeat the ` +
      'original main dispatch whose source is this SHA'
  );
}

function parseArgs(argv) {
  const options = { execute: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      assert.ok(index < argv.length, `${arg} needs a value`);
      return argv[index];
    };
    if (arg === '--app') options.app = value();
    else if (arg === '--sha') options.sha = value();
    else if (arg === '--live') options.live = value();
    else if (arg === '--rerun') options.rerunRunId = value();
    else if (arg === '--execute') options.execute = true;
    else assert.fail(`Unknown argument: ${arg}`);
  }
  return options;
}

const cliGh = (args) =>
  JSON.parse(
    execFileSync('gh', args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 20_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  );

export function main(argv = process.argv.slice(2), gh = cliGh) {
  const options = parseArgs(argv);
  const plan = planReleaseDispatch({ ...options, gh });
  process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  if (plan.kind === 'refuse') {
    process.exitCode = 1;
    return plan;
  }
  for (const args of [plan.createTag, plan.args].filter(Boolean)) {
    if (options.execute) {
      execFileSync('gh', args, { stdio: 'inherit' });
    } else {
      process.stdout.write(
        `dry run; pass --execute to run: gh ${args.join(' ')}\n`
      );
    }
  }
  return plan;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
