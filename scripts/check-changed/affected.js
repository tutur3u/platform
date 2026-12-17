// Select type-check packages from a Turbo dry graph. This run must not execute a
// task. The type-check step reuses its task list to see what is cached.

const fs = require('node:fs');
const path = require('node:path');
const { localRun } = require('../turbo-local.js');

const REQUESTED_TASKS = new Set(['type-check', 'test']);
const SHA = /^[0-9a-f]{7,64}$/i;

function turboDryArgs(mergeBase) {
  if (!SHA.test(mergeBase)) throw new Error('merge base must be a commit sha');
  return [
    'run',
    'type-check',
    'test',
    '--dry=json',
    `--filter=...[${mergeBase}]`,
    '--concurrency=2',
    '--output-logs=none',
  ];
}

function parseDryJson(stdout) {
  const text = String(stdout ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function workspaceDirectory(task, byName) {
  const directory = String(task?.directory ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '');
  if (/^(?:apps|packages)\/[^/]+$/.test(directory)) return directory;
  return byName.get(task?.package) ?? null;
}

// `packages` is Turbo's filter scope (changed packages and their dependents).
// `tasks` also lists prerequisites such as ^build and ^type-check. Keep a
// package only when the scope names it and it owns a requested type-check or
// test task. Returns null when the payload has no scope list.
function workspacesFromDry(payload, workspaces = []) {
  if (!payload || !Array.isArray(payload.packages)) return null;
  const byName = new Map(
    workspaces
      .filter((entry) => entry.name)
      .map((entry) => [entry.name, entry.workspace])
  );
  const requested = new Set();
  for (const task of payload.tasks ?? []) {
    if (!REQUESTED_TASKS.has(task?.task)) continue;
    const workspace = workspaceDirectory(task, byName);
    if (workspace) requested.add(workspace);
  }
  const selected = [];
  for (const name of payload.packages) {
    const workspace = byName.get(name);
    if (!workspace || !requested.has(workspace)) continue;
    selected.push(workspace);
  }
  return [...new Set(selected)].sort();
}

function selectAffectedWorkspaces({
  root,
  mergeBase,
  env = {},
  run = localRun,
  spawn,
  timeout,
  workspaces = [],
}) {
  let args;
  try {
    args = turboDryArgs(mergeBase);
  } catch {
    return { ok: false, reason: 'invalid merge base' };
  }
  const binary = path.join(root, 'node_modules', '.bin', 'turbo');
  const command = fs.existsSync(binary) ? binary : 'turbo';
  let result;
  try {
    // The type-check run uses the same local cache rules, so a task that is
    // planned as cached is cached there too.
    const turbo = run(args, env);
    result = spawn(command, turbo.args, {
      cwd: root,
      encoding: 'utf8',
      env: { ...turbo.env, TURBO_CONCURRENCY: '2' },
      maxBuffer: 64 * 1024 * 1024,
      ...(timeout && { timeout }),
    });
  } catch {
    return { ok: false, reason: 'turbo dry failed' };
  }
  if (!result || result.error || result.status !== 0) {
    return { ok: false, reason: 'turbo dry failed' };
  }
  const payload = parseDryJson(result.stdout);
  const selected = workspacesFromDry(payload, workspaces);
  if (!selected) return { ok: false, reason: 'turbo dry JSON missing' };
  return { ok: true, workspaces: selected, tasks: payload.tasks };
}

module.exports = {
  parseDryJson,
  selectAffectedWorkspaces,
  turboDryArgs,
  workspacesFromDry,
};
