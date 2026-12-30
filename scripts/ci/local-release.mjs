import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import trustedCli from '../trusted-ttr.js';
import { assertGitHubAncestor } from './independent-release-ci.mjs';
import { releaseTarget } from './local-release-targets.mjs';
import { freshReleaseRead, requirePinnedSource } from './pinned-source.mjs';
import {
  readPublishReceipt,
  rollbackPlan,
} from './web-vinext-hosted-rollback.mjs';
import { RECEIPT_SCHEMA } from './web-vinext-sealed-artifact.mjs';
import {
  checkArtifacts,
  checkRun,
  ghCli,
  WORKFLOW_REF,
} from './web-vinext-sealed-provenance.mjs';

const REPO = 'tutur3u/platform';
const REMOTE = `https://github.com/${REPO}.git`;
const DIGEST = /^[0-9a-f]{64}$/u;
const SHA = /^[0-9a-f]{40}$/u;
const RUN = /^[1-9]\d{0,15}$/u;
const BUILD_HOSTS = new Set([
  'macbook1',
  'mmp64l02-a022e8',
  'macstudio1',
  'skr-studio',
  'sokora',
  'sokora-ubuntu',
  'skr-linux',
]);
const BUILD_DISK_FLOOR = 50n * 1024n ** 3n;

export function readReleaseArgs(args) {
  const [name, ...tail] = args;
  const target = releaseTarget(name);
  const settings = { target };
  const options = { '--sha': 'sha', '--override': 'override' };
  for (let i = 0; i < tail.length; i += 2) {
    const key = Object.hasOwn(options, tail[i]) && options[tail[i]];
    const value = tail[i + 1];
    if (!key || settings[key] || !value || value.startsWith('--'))
      throw new Error(
        'Use bun deploy:local <app> [--sha <sha>] [--override <reason>]'
      );
    settings[key] = value;
  }
  if (settings.sha && !SHA.test(settings.sha))
    throw new Error('Use a full source SHA');
  if (
    settings.override &&
    !/^[^\u0000-\u001f\u007f]{1,300}$/u.test(settings.override)
  )
    throw new Error('Record a short single-line override reason');
  return settings;
}

export function assertBuildHost(host, available) {
  if (!BUILD_HOSTS.has(host.toLowerCase().split('.')[0]))
    throw new Error('This host is outside the trusted release build fleet');
  if (available < BUILD_DISK_FLOOR)
    throw new Error(
      'Local release builds require at least 50 GiB free on the clone volume'
    );
}

export function selectReleaseSource({
  head,
  dirty,
  pin,
  sha = head,
  override,
}) {
  if (!SHA.test(sha ?? '') || pin?.source !== sha || !SHA.test(pin.mainHead))
    throw new Error('The build source must match the admitted main commit');
  if ((dirty || (head !== sha && head !== pin.mainHead)) && !override)
    throw new Error(
      'Use a clean checkout of the admitted source or main, or record an override'
    );
  return sha;
}

// Only publishers with a separate source contract can accept an older pin.
// Other receivers still require source_sha === github.sha at dispatch.
export function qualifySource(
  target,
  source,
  previous,
  gh = freshReleaseRead,
  admit = requirePinnedSource
) {
  const ref = gh(['api', `repos/${REPO}/git/ref/heads/main`]);
  assert.equal(ref.ref, 'refs/heads/main');
  assert.equal(ref.object.type, 'commit');
  const dispatch = ref.object.sha;
  assert.match(dispatch, SHA);
  if (!target.family && dispatch !== source)
    throw new Error('This publisher still requires the main dispatch SHA');
  const pin = admit({ app: target.name, source, dispatch, gh });
  assert.equal(pin.source, source, 'Changed release source');
  assert.match(pin.mainHead, SHA);
  if (previous) {
    assert.equal(previous.source, source, 'Changed release source');
    assertGitHubAncestor(
      previous.mainHead,
      pin.mainHead,
      gh,
      'Main was rewritten'
    );
  }
  return pin;
}

function allowedEnv(names) {
  return Object.fromEntries(
    names
      .filter((name) => process.env[name])
      .map((name) => [name, process.env[name]])
  );
}

const processEnv = () => allowedEnv(['PATH', 'HOME', 'TMPDIR', 'LANG']);
const gitEnv = () => ({
  ...processEnv(),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
});
const ghEnv = () => ({
  ...allowedEnv([
    'PATH',
    'HOME',
    'GH_TOKEN',
    'GITHUB_TOKEN',
    'GH_CONFIG_DIR',
    'XDG_CONFIG_HOME',
  ]),
  GH_PROMPT_DISABLED: '1',
});

function command(
  tool,
  args,
  { env, cwd, input, inherit, timeout = 30_000 } = {}
) {
  try {
    return execFileSync(tool, args, {
      cwd,
      env,
      input,
      encoding: 'utf8',
      timeout,
      stdio: [
        input ? 'pipe' : 'ignore',
        inherit ? 'inherit' : 'pipe',
        inherit ? 'inherit' : 'pipe',
      ],
    })?.trim();
  } catch {
    throw new Error(
      `${tool} failed. Check its authenticated session or the release receipt.`
    );
  }
}
const git = (...args) =>
  command(
    'git',
    ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { env: gitEnv() }
  );

export function dispatchRun(workflow, inputs) {
  const result = JSON.parse(
    command(
      'gh',
      [
        'api',
        '--method',
        'POST',
        '-H',
        'X-GitHub-Api-Version: 2026-03-10',
        `repos/${REPO}/actions/workflows/${workflow}/dispatches`,
        '--input',
        '-',
      ],
      { env: ghEnv(), input: JSON.stringify({ ref: 'main', inputs }) }
    )
  );
  const id = String(result.workflow_run_id ?? '');
  if (
    !RUN.test(id) ||
    result.html_url !== `https://github.com/${REPO}/actions/runs/${id}`
  )
    throw new Error(
      'The dispatch receipt could not be confirmed. Inspect Actions before retrying.'
    );
  return { workflow, id, url: result.html_url };
}

export function requireReleaseStep(run, target, source, gh = freshReleaseRead) {
  const get = (path) =>
    gh(['api', `repos/${REPO}/actions/runs/${run.id}${path}`]);
  const result = get('');
  const workflow = `.github/workflows/${run.workflow}`;
  if (
    String(result.id) !== run.id ||
    ![workflow, `${workflow}@refs/heads/main`].includes(result.path) ||
    !RUN.test(String(result.run_attempt)) ||
    result.event !== 'workflow_dispatch' ||
    result.head_branch !== 'main' ||
    run.workflow !== target.workflow ||
    !SHA.test(result.head_sha ?? '') ||
    result.status !== 'completed' ||
    (source && !target.family && result.head_sha !== source) ||
    result.repository?.full_name !== REPO ||
    result.head_repository?.full_name !== REPO ||
    result.conclusion !== 'success'
  )
    throw new Error('The release run did not confirm the requested dispatch');
  if (source) assertGitHubAncestor(source, result.head_sha, gh);
  const { jobs, total_count } = get(
    `/attempts/${result.run_attempt}/jobs?per_page=100`
  );
  const matches = jobs?.flatMap((job) =>
    (job.steps ?? [])
      .filter((step) => step.name === target.verifyStep)
      .map((step) => ({ job, step }))
  );
  if (
    total_count !== jobs?.length ||
    matches?.length !== 1 ||
    String(matches[0].job.run_id) !== run.id ||
    matches[0].job.head_sha !== result.head_sha ||
    matches[0].job.conclusion !== 'success' ||
    matches[0].step.conclusion !== 'success'
  )
    throw new Error('The workflow completed without verified publication');
  return result;
}

// The hosted publisher verifies the complete attestation and sealed bundle.
// Retain both GitHub zip digests and only download the small seal manifest here.
export function webSeal(runId, source, family, gh = freshReleaseRead) {
  const endpoint = `repos/${REPO}/actions/runs/${runId}`;
  const run = checkRun(gh(['api', endpoint]), source);
  assert.equal(String(run.id), runId);
  assert.equal(run.head_branch, 'main');
  assert.equal(run.run_attempt, 1);
  assertGitHubAncestor(source, run.head_sha, gh);
  const list = gh(['api', `${endpoint}/artifacts?per_page=100`]);
  assert.equal(list.total_count, 2, 'Expected one family and its seal receipt');
  const artifacts = checkArtifacts(list);
  const artifact = artifacts[`web-vinext-sealed-${family}`];
  const receipt = artifacts['web-vinext-sealed-receipt'];
  for (const item of [artifact, receipt])
    assert.ok(
      Number.isSafeInteger(item?.id) && item.id > 0,
      'Missing sealed artifact'
    );
  assert.notEqual(artifact.id, receipt.id);
  assert.ok(list.artifacts.every((item) => item.expired === false));
  const size = list.artifacts.find(
    (item) => item.id === receipt.id
  ).size_in_bytes;
  assert.ok(Number.isSafeInteger(size) && size > 0 && size < 128 * 1024);
  return { runId, workflowSha: run.head_sha, artifact, receipt };
}

export function sealDigest(seal, source, family, manifest) {
  assert.equal(manifest.schema, RECEIPT_SCHEMA);
  assert.equal(manifest.sha, source);
  const { run } = manifest;
  assert.equal(run.repository, REPO);
  assert.equal(String(run.runId), seal.runId);
  assert.equal(String(run.runAttempt), '1');
  assert.equal(run.workflowRef, WORKFLOW_REF);
  assert.equal(run.sourceSha, source);
  assert.equal(run.workflowSha, seal.workflowSha);
  assert.match(run.toolingSha256, DIGEST);
  assert.deepEqual(Object.keys(manifest.families), [family]);
  const { sealSha256 } = manifest.families[family];
  assert.match(sealSha256, DIGEST);
  return { sealSha256, toolingSha256: run.toolingSha256 };
}

function readManifest(directory, receipt) {
  const bytes = ghCli(
    ['api', `repos/${REPO}/actions/artifacts/${receipt.id}/zip`],
    { raw: true }
  );
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    receipt.digest
  );
  const zip = join(directory, 'seal-receipt.zip');
  writeFileSync(zip, bytes, { mode: 0o600, flag: 'wx' });
  return JSON.parse(
    command('unzip', ['-p', zip, 'receipt.json'], { env: processEnv() })
  );
}

export function webProof(run, family, source, seal, digest, receipt) {
  const evidence = receipt.families?.[family];
  assert.equal(run.run_attempt, 1);
  assert.equal(String(receipt.runIdentity), String(run.id));
  assert.equal(String(receipt.sealRunId), seal.runId);
  assert.equal(receipt.sha, source);
  assert.equal(receipt.failed, undefined);
  assert.deepEqual(Object.keys(receipt.families), [family]);
  assert.ok(['live', 'no-op'].includes(evidence?.status));
  assert.ok(evidence.preimage?.version && evidence.preimage.deployment);
  assert.ok(Number.isFinite(Date.parse(evidence.verifiedAt)));
  assert.ok(Number.isFinite(Date.parse(receipt.verifiedAt)));
  assert.equal(
    evidence.sealSha256,
    digest.sealSha256,
    'Published seal differs from the admitted build'
  );
  // Reuse the rollback reader's identity checks without issuing any writes.
  const deployment =
    evidence.status === 'live'
      ? rollbackPlan(receipt, { family, runId: String(run.id) })
          .activeDeployment
      : evidence.preimage.deployment;
  return {
    sealSha256: evidence.sealSha256,
    status: evidence.status,
    deployment,
  };
}

export function watchRelease(run) {
  console.log(run.url);
  command(
    'gh',
    [
      'run',
      'watch',
      run.id,
      '--repo',
      REPO,
      '--exit-status',
      '--interval',
      '10',
    ],
    {
      env: ghEnv(),
      inherit: true,
      timeout: 90 * 60 * 1000,
    }
  );
}

function record(path, value) {
  const next = `${path}.next`;
  writeFileSync(next, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  renameSync(next, path);
}

export function prepareBuildCheckout({ source, mainHead }, clone, run = git) {
  // The source checkout contains only the approved product. Read the build
  // driver from the separately admitted main revision, even for an older pin.
  const tools = join(clone, '..', 'tools');
  mkdirSync(tools, { mode: 0o700 });
  run('init', '--quiet', clone);
  const inClone = (...args) => run('-C', clone, ...args);
  inClone(
    'fetch',
    '--depth=1',
    '--no-tags',
    REMOTE,
    ...new Set([source, mainHead])
  );
  inClone('checkout', '--detach', source);
  assert.equal(inClone('rev-parse', 'HEAD'), source);
  run(
    '-C',
    tools,
    `--git-dir=${join(clone, '.git')}`,
    `--work-tree=${tools}`,
    'restore',
    `--source=${mainHead}`,
    '--worktree',
    '--',
    // The driver imports shared workspace modules outside scripts/.
    '.'
  );
  return join(tools, 'scripts/ci/local-release-build.mjs');
}

function localBuild(pin, target, clone, cli) {
  const driver = prepareBuildCheckout(pin, clone);
  const runtime = join(homedir(), '.bun', 'bin');
  command(
    cli,
    ['resources', 'run', '--', 'node', driver, target.name, pin.source],
    {
      cwd: clone,
      inherit: true,
      timeout: 90 * 60 * 1000,
      env: { ...processEnv(), PATH: `${runtime}:${process.env.PATH}` },
    }
  );
}

function deploy(args) {
  const settings = readReleaseArgs(args);
  const host = hostname();
  const scratch = join(homedir(), 'ci');
  mkdirSync(scratch, { recursive: true, mode: 0o700 });
  const fs = statfsSync(scratch, { bigint: true });
  assertBuildHost(host, fs.bavail * fs.bsize);
  const head = git('rev-parse', 'HEAD');
  const pin = qualifySource(settings.target, settings.sha ?? head);
  const source = selectReleaseSource({
    head,
    dirty: Boolean(git('status', '--porcelain=v1', '--untracked-files=all')),
    pin,
    sha: settings.sha,
    override: settings.override,
  });
  const cli = trustedCli.trustedTtr();
  const directory = mkdtempSync(join(scratch, 'local-release-'));
  const receipt = join(directory, 'release.json');
  const clone = join(directory, 'source');
  const state = {
    app: settings.target.name,
    host,
    source,
    admission: pin,
    override: settings.override ?? null,
    startedAt: new Date().toISOString(),
    status: 'building',
    runs: [],
  };
  const save = () => record(receipt, state);
  console.log(`Release receipt: ${receipt}`);
  save();
  try {
    const { target } = settings;
    localBuild(pin, target, clone, cli);
    const request = {
      ...settings.target.inputs,
      release: true,
      source_sha: source,
    };
    state.admission = qualifySource(target, source, pin);
    if (target.family) {
      const seal = dispatchRun('web-vinext-families-build.yaml', {
        sha: source,
        families: settings.target.family,
      });
      state.runs.push(seal);
      state.status = 'sealing';
      save();
      watchRelease(seal);
      state.seal = webSeal(seal.id, source, target.family);
      state.digest = sealDigest(
        state.seal,
        source,
        target.family,
        readManifest(directory, state.seal.receipt)
      );
      state.admission = qualifySource(target, source, state.admission);
      request.seal_run_id = seal.id;
    }
    const release = dispatchRun(settings.target.workflow, request);
    state.runs.push(release);
    state.status = 'publishing';
    save();
    watchRelease(release);
    const run = requireReleaseStep(release, target, source);
    if (target.family) {
      assert.deepEqual(
        webSeal(state.seal.runId, source, target.family),
        state.seal
      );
      state.publication = webProof(
        run,
        target.family,
        source,
        state.seal,
        state.digest,
        readPublishReceipt(run, directory, (args, options) =>
          options?.raw ? ghCli(args, options) : freshReleaseRead(args)
        )
      );
    }
    state.status =
      state.publication?.status === 'no-op' ? 'unchanged' : 'verified';
    if (state.publication?.status === 'live') state.rollbackRunId = release.id;
  } catch (error) {
    state.status = 'incomplete';
    throw error;
  } finally {
    save();
    rmSync(clone, { recursive: true, force: true });
    rmSync(join(directory, 'tools'), { recursive: true, force: true });
  }
}

export function readRollbackArgs([name, flag, runId, ...rest]) {
  const target = releaseTarget(name);
  if (
    !target.family ||
    flag !== '--run' ||
    !RUN.test(runId ?? '') ||
    rest.length
  )
    throw new Error(
      'Use bun deploy:local:rollback web/<family> --run <publish-run-id>'
    );
  return { target, runId };
}

function rollback(args) {
  const { target, runId } = readRollbackArgs(args);
  const run = dispatchRun(target.workflow, {
    ...target.inputs,
    rollback_run_id: runId,
  });
  watchRelease(run);
  requireReleaseStep(run, target);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const args = process.argv.slice(2);
    if (args.includes('--help')) {
      console.log(
        'bun deploy:local <app> [--sha <main-sha>] [--override <reason>]'
      );
      console.log(
        'bun deploy:local:rollback web/<family> --run <publish-run-id>'
      );
    } else if (args[0] === 'rollback') rollback(args.slice(1));
    else deploy(args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
