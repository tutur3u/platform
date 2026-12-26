#!/usr/bin/env node

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MOBILE_PATH_PREFIX = 'apps/mobile-react-native/';
const FALLBACK_GIT_LOCAL_ENV_KEYS = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR',
  'GIT_DIR',
  'GIT_INDEX_FILE',
  'GIT_NAMESPACE',
  'GIT_OBJECT_DIRECTORY',
  'GIT_PREFIX',
  'GIT_WORK_TREE',
];

function runGit(execFile, args) {
  return execFile('git', args, {
    encoding: 'utf8',
  });
}

function getCurrentBranch(execFile = execFileSync) {
  return runGit(execFile, ['branch', '--show-current']).trim();
}

function getStagedFiles(execFile = execFileSync) {
  const output = runGit(execFile, [
    'diff',
    '--cached',
    '--name-only',
    '--diff-filter=ACMRD',
  ]);

  return output
    .split(/\r?\n/)
    .map((file) => file.trim())
    .filter(Boolean);
}

function touchesMobile(files) {
  return files.some(
    (file) =>
      file === 'apps/mobile-react-native' || file.startsWith(MOBILE_PATH_PREFIX)
  );
}

function getGitLocalEnvKeys(execFile = execFileSync) {
  try {
    const output = runGit(execFile, ['rev-parse', '--local-env-vars']);
    const keys = output
      .split(/\r?\n/)
      .map((key) => key.trim())
      .filter(Boolean);

    return keys.length > 0 ? keys : FALLBACK_GIT_LOCAL_ENV_KEYS;
  } catch {
    return FALLBACK_GIT_LOCAL_ENV_KEYS;
  }
}

function createChildEnv(
  env = process.env,
  gitLocalEnvKeys = getGitLocalEnvKeys()
) {
  const childEnv = { ...env };

  for (const key of gitLocalEnvKeys) {
    delete childEnv[key];
  }

  return childEnv;
}

// A resource broker can put a launcher for `node` first on PATH, which costs
// seconds each time. Commit checks start several and never queue.
function withoutLauncher(env) {
  const folder = path.dirname(process.execPath);
  return { ...env, PATH: `${folder}${path.delimiter}${env.PATH ?? ''}` };
}

function runCommand(command, args, spawnImpl = spawnSync, env = process.env) {
  const result = spawnImpl(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: createChildEnv(env),
  });

  if (result.error) {
    throw result.error;
  }

  return result.status ?? 1;
}

function runPreCommit({
  env = process.env,
  execFile = execFileSync,
  exists = fs.existsSync,
  log = console.log,
  spawn = spawnSync,
} = {}) {
  const stagedFiles = getStagedFiles(execFile);
  if (stagedFiles.length === 0) {
    return 0;
  }

  // Other branches get formatting, lint and a time-limited type-check of the
  // changed workspaces. The pre-push hook adds their dependents.
  if (getCurrentBranch(execFile) !== 'main') {
    const skipped = /^(?:1|true)$/i.test(env.CI ?? '')
      ? 'CI runs its own checks'
      : env.TUTURUUU_PRE_COMMIT === '0'
        ? 'TUTURUUU_PRE_COMMIT=0'
        : exists('node_modules')
          ? null
          : 'dependencies are not installed here (bun install)';
    if (skipped) {
      log(`pre-commit: NOT CHECKED - ${skipped}.`);
      return 0;
    }
    return runCommand(
      'node',
      ['scripts/check-changed.js', '--commit-hook', '--files', ...stagedFiles],
      spawn,
      withoutLauncher(env)
    );
  }

  // Direct main commits (D191b) check exactly the staged paths with the
  // admitted changed-files gate: formatting, lint, affected type-check and
  // tests, and every auth guard for staged app/package source. Whole-repo
  // `bun validate` is not run here, so unrelated global failures cannot block
  // a scoped commit or push owners toward branch workarounds. Main CI stays
  // authoritative. `--files` consumes the rest of argv, so it stays last.
  const shouldRunMobileCheck = touchesMobile(stagedFiles);
  const commands = [['bun', ['check:changed', '--files', ...stagedFiles]]];

  if (shouldRunMobileCheck) {
    commands.push(['bun', ['check:mobile']]);
  }

  for (const [command, args] of commands) {
    const exitCode = runCommand(command, args, spawn);
    if (exitCode !== 0) {
      return exitCode;
    }
  }

  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = runPreCommit();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Pre-commit hook failed.'
    );
    process.exitCode = 1;
  }
}

module.exports = {
  createChildEnv,
  getGitLocalEnvKeys,
  getCurrentBranch,
  getStagedFiles,
  runPreCommit,
  runCommand,
  touchesMobile,
};
