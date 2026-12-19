const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function isCheckout(dir) {
  return (
    fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false }) !==
      undefined ||
    (fs.lstatSync(path.join(dir, 'HEAD'), { throwIfNoEntry: false }) !==
      undefined &&
      fs
        .lstatSync(path.join(dir, 'objects'), { throwIfNoEntry: false })
        ?.isDirectory())
  );
}

function walkArtifact(
  dir,
  { remove = false, maxDepth = 32, maxEntries = 10000 } = {}
) {
  let entries = 0;
  function visit(target, depth) {
    if (++entries > maxEntries || depth > maxDepth)
      throw new Error('scan limit');
    if (
      path.basename(target) === '.git' ||
      (depth > 0 && isCheckout(path.dirname(target)))
    )
      throw new Error('nested-checkout');
    const stat = fs.lstatSync(target);
    if (!stat.isDirectory()) {
      if (remove) fs.unlinkSync(target);
      return;
    }
    if (isCheckout(target)) throw new Error('nested-checkout');
    const handle = fs.opendirSync(target);
    try {
      let entry = handle.readSync();
      while (entry !== null) {
        visit(path.join(target, entry.name), depth + 1);
        entry = handle.readSync();
      }
    } finally {
      handle.closeSync();
    }
    // Never recursively remove a directory: a newly added checkout must survive.
    if (remove) {
      if (isCheckout(target)) throw new Error('nested-checkout');
      fs.rmdirSync(target);
    }
  }
  try {
    visit(dir, 0);
    return null;
  } catch (error) {
    return error.message === 'nested-checkout'
      ? error.message
      : 'artifact-scan-unknown';
  }
}

function artifactCheckoutSafety(dir, worktree) {
  try {
    for (
      let ancestor = path.dirname(dir);
      ancestor !== worktree;
      ancestor = path.dirname(ancestor)
    ) {
      if (isCheckout(ancestor)) return 'nested-checkout';
      if (ancestor === path.dirname(ancestor)) return 'artifact-scan-unknown';
    }
    return walkArtifact(dir);
  } catch {
    return 'artifact-scan-unknown';
  }
}

// Unprivileged lsof warns once per filesystem it cannot stat (Docker overlay
// and nsfs mounts), then notes that its output may be incomplete. That only
// matters when the unreadable mount could hold the artifact, so such a warning
// is dropped only for a plain absolute mount that is neither the root, nor an
// ancestor of the artifact's real path, nor inside it. Everything else, and
// any failure to resolve the path, keeps the artifact's liveness unknown.
//
// Known limit: lsof run as an unprivileged user cannot see files held open by
// other users, so a root container process using a bind-mounted worktree can
// be missed. Docker's warnings used to block pruning on those hosts by
// accident; enable prune there only once it refuses bind-mounted worktrees.
const STAT_WARNING = /^lsof: WARNING: can't stat\(\) (\S+) file system (\/.*)$/;
const INCOMPLETE_NOTE = /^\s+Output information may be incomplete\.$/;

const within = (parent, child) =>
  parent === '/' || child === parent || child.startsWith(`${parent}/`);

// `stderr` without the warnings that cannot concern `dir`; the original text,
// untouched, when none was dropped.
function withoutUnrelatedStatWarnings(stderr, dir) {
  let real;
  try {
    real = fs.realpathSync(dir);
  } catch {
    return stderr; // cannot tell where the artifact really is
  }
  let afterIgnored = false;
  let dropped = false;
  const kept = [];
  for (const line of stderr.split('\n')) {
    const mount = STAT_WARNING.exec(line)?.[2];
    const ignorable =
      mount !== undefined &&
      !/[\\^]/.test(mount) && // lsof escapes odd bytes; do not guess
      !within(mount, real) &&
      !within(real, mount);
    if (ignorable) {
      afterIgnored = true;
      dropped = true;
    } else if (afterIgnored && INCOMPLETE_NOTE.test(line)) {
      afterIgnored = false;
    } else {
      afterIgnored = false;
      kept.push(line);
    }
  }
  return dropped ? kept.join('\n').trim() : stderr;
}

function artifactLiveness(dir, spawnFile = spawnSync) {
  try {
    const result = spawnFile('lsof', ['-nP', '-Fpf', '+D', dir], {
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stderr =
      typeof result.stderr === 'string'
        ? withoutUnrelatedStatWarnings(result.stderr, dir)
        : result.stderr;
    if (result.error || result.signal || stderr?.trim())
      return 'liveness-unknown';
    if ([0, 1].includes(result.status) && result.stdout?.trim())
      return 'in-use';
    if (result.status === 1 && result.stdout === '' && stderr === '')
      return null;
  } catch {
    // A missing tool or failed probe cannot establish disuse.
  }
  return 'liveness-unknown';
}

module.exports = { artifactCheckoutSafety, artifactLiveness, walkArtifact };
