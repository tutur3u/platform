// Release dispatch helper: starts an app's production publisher on a SHA the
// publisher will admit.
//
// A publisher dispatched on refs/heads/main binds its source to the main tip
// at dispatch time. With main moving every few minutes, that tip rarely has an
// exact-SHA Test verdict, so the plan step refuses it. This helper never
// dispatches on main. It first proves the requested SHA is a release tip (four
// gates green at that SHA and the publisher's admission accepts it), then
// either dispatches on the existing `release/<app>/<sha12>` tag, which pins the
// source, or reruns an earlier main dispatch whose source is that SHA. A rerun
// repeats the original inputs, which the runs API does not return, so it is
// offered only for workflows that publish exactly one catalog app. The deploy
// coordinator refuses every release tag while main-follow is off, so the tag
// route is refused here first when main turns it off. It prints the `gh`
// command by default; `--execute` runs it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolveReleaseTagCommit } from './independent-release-ci.mjs';
import {
  assertAllowedDispatchTarget,
  CATALOG_BY_APP,
} from './main-follow-catalog.mjs';
import {
  gateVerdicts,
  publisherAdmits,
  RELEASE_GATE_WORKFLOWS,
} from './release-tip.mjs';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9][0-9]{0,19}$/u;
const COORDINATOR_CONFIG = 'apps/deploy-coordinator/cloudflare.config.ts';
const MAIN_FOLLOW_SWITCH =
  /^\s*DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings\.text\('([^']*)'\),$/gmu;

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

/**
 * Why the coordinator would refuse any release tag, or null when main has
 * main-follow on. Reads main's current config, not this checkout's. A switch
 * that cannot be read counts as off. The coordinator still decides: it runs
 * the last published config and also needs an active claim for the tag.
 */
function releaseTagRefusal(gh) {
  try {
    const file = gh([
      'api',
      `repos/${REPOSITORY}/contents/${COORDINATOR_CONFIG}?ref=main`,
    ]);
    assert.equal(file?.encoding, 'base64', 'unexpected file encoding');
    const config = Buffer.from(file.content, 'base64').toString('utf8');
    const values = [...config.matchAll(MAIN_FOLLOW_SWITCH)];
    assert.equal(values.length, 1, 'expected exactly one switch');
    if (values[0][1] === 'true') return null;
    return (
      'main-follow is off (DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED in ' +
      `${COORDINATOR_CONFIG} on main), so the deploy coordinator refuses ` +
      'every release tag'
    );
  } catch (error) {
    return (
      'cannot confirm that main-follow is on, and the deploy coordinator ' +
      'refuses every release tag while it is off: ' +
      `${error instanceof Error ? error.message : String(error)}`
    );
  }
}

const dispatchFields = (inputs) =>
  Object.entries(inputs).flatMap(([key, value]) => ['-f', `${key}=${value}`]);

/**
 * The single safe way to start `app`'s publisher at `sha`, or a refusal.
 * Refuses unless `sha` has all four gates green and the publisher's admission
 * accepts it. While main-follow is off, only a rerun is possible.
 */
export function planReleaseDispatch({ app, sha, gh, rerunRunId, admits }) {
  assert.ok(Object.hasOwn(CATALOG_BY_APP, app), `Not a catalog app: ${app}`);
  assert.match(sha ?? '', SHA, 'Release dispatch needs a full SHA');
  const { workflow, inputs } = CATALOG_BY_APP[app];
  const refuse = (reason) => ({ kind: 'refuse', app, sha, reason });

  const tagRefusal = releaseTagRefusal(gh);
  const canRerun =
    rerunRunId !== undefined && appsPublishedBy(workflow).length === 1;
  if (tagRefusal && !canRerun) return refuse(tagRefusal);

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
  if (tagCommit(tagName, gh) === sha) {
    if (tagRefusal) return refuse(tagRefusal);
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
      args: [
        'workflow',
        'run',
        workflow,
        '--repo',
        REPOSITORY,
        '--ref',
        `refs/tags/${tagName}`,
        ...dispatchFields(inputs(sha)),
      ],
    };
  }

  if (rerunRunId !== undefined) {
    assert.match(String(rerunRunId), RUN_ID, 'Invalid run id');
    if (!canRerun) {
      return refuse(
        `${workflow} publishes several apps and the run does not record which ` +
          `one; dispatch on the ${tagName} tag instead`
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
    `no ${tagName} tag at this SHA and no --rerun run; a main dispatch would ` +
      'bind the current main tip instead, so create the tag or rerun the ' +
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
  if (options.execute) {
    execFileSync('gh', plan.args, { stdio: 'inherit' });
  } else {
    process.stdout.write(
      `dry run; pass --execute to run: gh ${plan.args.join(' ')}\n`
    );
  }
  return plan;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
