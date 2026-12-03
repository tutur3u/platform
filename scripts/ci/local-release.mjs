import { execFileSync } from 'node:child_process';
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
import { releaseTarget } from './local-release-targets.mjs';
import trustedCli from '../trusted-ttr.js';

const REPO = 'tutur3u/platform';
const REMOTE = `https://github.com/${REPO}.git`;
const MAIN = 'refs/heads/main';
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
  main,
  sha = head,
  override,
}) {
  if (!SHA.test(sha ?? '') || sha !== main)
    throw new Error('The build source must match the current origin/main SHA');
  if ((dirty || head !== sha) && !override)
    throw new Error(
      'Use a clean checkout at the exact origin/main SHA or record an override'
    );
  return sha;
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

function mainTip() {
  const [sha, ref] = git(
    'ls-remote',
    '--exit-code',
    '--refs',
    REMOTE,
    MAIN
  ).split(/\s+/u);
  if (!SHA.test(sha) || ref !== MAIN)
    throw new Error('Cannot prove the public origin main tip');
  return sha;
}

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

function requireReleaseStep(run, stepName, source) {
  const get = (path) =>
    JSON.parse(
      command('gh', ['api', `repos/${REPO}/actions/runs/${run.id}${path}`], {
        env: ghEnv(),
      })
    );
  const result = get('');
  const workflow = `.github/workflows/${run.workflow}`;
  if (
    String(result.id) !== run.id ||
    ![workflow, `${workflow}@refs/heads/main`].includes(result.path) ||
    !RUN.test(String(result.run_attempt)) ||
    result.event !== 'workflow_dispatch' ||
    result.head_branch !== 'main' ||
    (source && result.head_sha !== source) ||
    result.repository?.full_name !== REPO ||
    result.head_repository?.full_name !== REPO ||
    result.conclusion !== 'success'
  )
    throw new Error('The release run did not confirm the requested dispatch');
  const { jobs } = get(`/attempts/${result.run_attempt}/jobs?per_page=100`);
  if (
    !jobs?.some(
      (job) =>
        job.conclusion === 'success' &&
        job.steps?.some(
          (step) => step.name === stepName && step.conclusion === 'success'
        )
    )
  )
    throw new Error('The workflow completed without verified publication');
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

function localBuild(source, target, clone, cli) {
  git(
    'clone',
    '--branch',
    'main',
    '--single-branch',
    '--depth',
    '1',
    '--no-tags',
    REMOTE,
    clone
  );
  if (git('-C', clone, 'rev-parse', 'HEAD') !== source)
    throw new Error('Main advanced while the disposable clone was created');
  const runtime = join(homedir(), '.bun', 'bin');
  command(
    cli,
    [
      'resources',
      'run',
      '--',
      'node',
      'scripts/ci/local-release-build.mjs',
      target.name,
      source,
    ],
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
  const source = selectReleaseSource({
    head: git('rev-parse', 'HEAD'),
    dirty: Boolean(git('status', '--porcelain=v1', '--untracked-files=all')),
    main: mainTip(),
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
    override: settings.override ?? null,
    startedAt: new Date().toISOString(),
    status: 'building',
    runs: [],
  };
  const save = () => record(receipt, state);
  console.log(`Release receipt: ${receipt}`);
  save();
  try {
    localBuild(source, settings.target, clone, cli);
    const request = {
      ...settings.target.inputs,
      release: true,
      source_sha: source,
    };
    if (mainTip() !== source)
      throw new Error('Main advanced after the local build');
    if (settings.target.family) {
      const seal = dispatchRun('web-vinext-families-build.yaml', {
        sha: source,
        families: settings.target.family,
      });
      state.runs.push(seal);
      state.status = 'sealing';
      save();
      watchRelease(seal);
      if (mainTip() !== source)
        throw new Error('Main advanced after the hosted seal');
      request.seal_run_id = seal.id;
    }
    const release = dispatchRun(settings.target.workflow, request);
    state.runs.push(release);
    state.status = 'publishing';
    save();
    watchRelease(release);
    requireReleaseStep(release, settings.target.verifyStep, source);
    state.status = 'verified';
    if (settings.target.family) state.rollbackRunId = release.id;
  } catch (error) {
    state.status = 'incomplete';
    throw error;
  } finally {
    save();
    rmSync(clone, { recursive: true, force: true });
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
  requireReleaseStep(run, target.verifyStep);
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
