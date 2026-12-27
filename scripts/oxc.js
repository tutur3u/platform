#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const { realpathSync, statSync } = require('node:fs');
const { availableParallelism } = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function oxcThreads(env = process.env) {
  const raw = (env.OXC_THREADS ?? '').trim();
  if (/^(?:[1-9]|1[0-6])$/.test(raw)) return raw;
  return String(Math.max(2, Math.min(8, availableParallelism())));
}

const MODES = {
  lint: ['oxlint', '--deny-warnings'],
  format: ['oxfmt', '--check'],
  write: ['oxfmt', '--write'],
};
const EXCLUDED = new Set([
  'node_modules',
  'dist',
  '.next',
  '.open-next',
  'coverage',
  '.worktrees',
  'tmp',
  '.git',
]);

function commandFor(mode, files, root = ROOT, env = process.env) {
  if (!MODES[mode] || !files.length) {
    throw new Error('Usage: bun oxc:<lint|format|write> <owned-file> ...');
  }
  const canonicalRoot = realpathSync(root);
  const selected = files.map((file) => {
    // Braces are glob syntax, but TanStack's optional route segment puts them
    // in real file names (`routes/{-$locale}/ship.tsx`); such a path passes
    // only when it names an existing file exactly as written.
    const literalFile = (() => {
      try {
        return statSync(path.resolve(root, file)).isFile();
      } catch {
        return false;
      }
    })();
    if (
      file.startsWith('-') ||
      /[*?!]/.test(file) ||
      (/[{}]/.test(file) && !literalFile)
    ) {
      throw new Error(
        `Pass explicit file paths, without flags or globs: ${file}`
      );
    }
    const absolute = realpathSync(path.resolve(root, file));
    const relative = path.relative(canonicalRoot, absolute);
    const segments = relative.split(path.sep);
    if (
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative) ||
      segments.some((segment) => EXCLUDED.has(segment)) ||
      /^(apps\/)(backend|tanstack-web|mobile)(\/|$)/.test(relative) ||
      !statSync(absolute).isFile()
    ) {
      throw new Error(
        `Select an active, repository-owned source file: ${file}`
      );
    }
    return absolute;
  });
  const [tool, ...options] = MODES[mode];
  const config = tool === 'oxlint' ? '.oxlintrc.json' : '.oxfmtrc.json';
  return {
    binary: path.join(root, 'node_modules', '.bin', tool),
    args: [
      '--config',
      path.join(root, config),
      ...options,
      '--threads',
      oxcThreads(env),
      ...selected,
    ],
  };
}

if (require.main === module) {
  try {
    const command = commandFor(process.argv[2], process.argv.slice(3));
    const result = spawnSync(command.binary, command.args, {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { commandFor, oxcThreads };
