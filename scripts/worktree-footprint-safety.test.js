const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  artifactLiveness,
  walkArtifact,
} = require('./worktree-footprint-safety.js');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'footprint-safety-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const artifact = path.join(root, 'artifact');
  fs.mkdirSync(path.join(artifact, 'deep'), { recursive: true });
  const file = path.join(artifact, 'deep/keep');
  fs.writeFileSync(file, 'keep');
  return { root, artifact, file };
}

for (const limit of [{ maxDepth: 0 }, { maxEntries: 1 }]) {
  test(`checkout scan preserves artifacts on ${JSON.stringify(limit)}`, (t) => {
    const { artifact, file } = fixture(t);
    assert.equal(walkArtifact(artifact, limit), 'artifact-scan-unknown');
    assert.equal(fs.readFileSync(file, 'utf8'), 'keep');
  });
}

test('deleting walk unlinks symlinks without visiting their targets', (t) => {
  const { root, artifact } = fixture(t);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(outside, '.git'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'keep'), 'checkout data');
  fs.symlinkSync(outside, path.join(artifact, 'linked-checkout'));
  assert.equal(walkArtifact(artifact, { remove: true }), null);
  assert.equal(fs.existsSync(artifact), false);
  assert.equal(
    fs.readFileSync(path.join(outside, 'keep'), 'utf8'),
    'checkout data'
  );
});

const note = '      Output information may be incomplete.';
const warn = (mount, type = 'overlay') =>
  `lsof: WARNING: can't stat() ${type} file system ${mount}\n${note}\n`;
const probe =
  (stderr, extra = {}) =>
  () => ({
    status: 1,
    signal: null,
    stdout: '',
    stderr,
    ...extra,
  });

// A real artifact directory, so the liveness check can resolve its path.
function liveness(t, stderr, { under = 'wt', extra } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'footprint-lsof-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const artifact = path.join(root, under, '.turbo');
  fs.mkdirSync(artifact, { recursive: true });
  const real = fs.realpathSync(artifact);
  const text = typeof stderr === 'function' ? stderr(real, root) : stderr;
  return artifactLiveness(artifact, probe(text, extra));
}

test('liveness ignores stat warnings for mounts away from the artifact', (t) => {
  const stderr =
    warn('/var/lib/docker/overlay2/a/merged') +
    warn('/run/docker/netns/1', 'nsfs');
  assert.equal(liveness(t, stderr), null);
});

test('liveness still reports a live process despite unrelated warnings', (t) => {
  const stderr = warn('/var/lib/docker/overlay2/a/merged');
  assert.equal(
    liveness(t, stderr, { extra: { status: 0, stdout: 'p123\nfcwd\n' } }),
    'in-use'
  );
});

test('liveness stays unknown when the unreadable mount is the artifact', (t) => {
  assert.equal(
    liveness(t, (real) => warn(real)),
    'liveness-unknown'
  );
});

test('liveness stays unknown when the unreadable mount is an ancestor', (t) => {
  assert.equal(
    liveness(t, (real) => warn(path.dirname(real))),
    'liveness-unknown'
  );
});

test('liveness stays unknown when the unreadable mount is inside the artifact', (t) => {
  assert.equal(
    liveness(t, (real) => warn(path.join(real, 'cache'))),
    'liveness-unknown'
  );
});

test('liveness compares whole path segments, not string prefixes', (t) => {
  const stderr = (real) =>
    warn(path.dirname(real) + 'x') + warn(real.slice(0, -2));
  assert.equal(liveness(t, stderr), null);
});

test('liveness stays unknown for a root mount', (t) => {
  assert.equal(liveness(t, warn('/')), 'liveness-unknown');
});

test('liveness resolves a symlinked artifact before comparing', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'footprint-lsof-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, 'target', '.turbo');
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(path.join(root, 'target'), path.join(root, 'link'));
  const viaLink = path.join(root, 'link', '.turbo');
  const stderr = warn(fs.realpathSync(path.join(root, 'target')));
  assert.equal(artifactLiveness(viaLink, probe(stderr)), 'liveness-unknown');
});

test('liveness stays unknown when the artifact path cannot be resolved', () => {
  const stderr = warn('/var/lib/docker/overlay2/a/merged');
  assert.equal(
    artifactLiveness(
      path.join(os.tmpdir(), 'footprint-missing', '.turbo'),
      probe(stderr)
    ),
    'liveness-unknown'
  );
});

test('liveness keeps warnings whose mount lsof escaped', (t) => {
  assert.equal(liveness(t, warn('/mnt/a\\x20b')), 'liveness-unknown');
  assert.equal(liveness(t, warn('/mnt/a^Mb')), 'liveness-unknown');
});

test('liveness parses a mount that contains " file system "', (t) => {
  assert.equal(liveness(t, warn('/mnt/a file system b/c')), null);
  // The warned mount is an ancestor with " file system " inside its own path:
  // a greedy fs-type pattern would parse its mount as just "/wt" and drop it.
  const nested = (real) => warn(path.dirname(real));
  assert.equal(
    liveness(t, nested, { under: 'x file system /wt' }),
    'liveness-unknown'
  );
});

test('liveness keeps a lone incomplete note and other stderr', (t) => {
  assert.equal(liveness(t, `${note}\n`), 'liveness-unknown');
  assert.equal(liveness(t, `lsof: other\n${note}\n`), 'liveness-unknown');
  assert.equal(
    liveness(t, warn('/var/lib/docker/x') + 'lsof: other\n'),
    'liveness-unknown'
  );
});

test('liveness stays unknown when an unrelated and an ancestor warning mix', (t) => {
  const stderr = (real) => warn('/var/lib/docker/x') + warn(path.dirname(real));
  assert.equal(liveness(t, stderr), 'liveness-unknown');
});

test('liveness keeps the note once the ignored warning is behind it', (t) => {
  const stderr = `${warn('/var/lib/docker/x')}${note}\n`;
  assert.equal(liveness(t, stderr), 'liveness-unknown');
});

test('liveness stays unknown for whitespace-only stderr', (t) => {
  assert.equal(liveness(t, '\n'), 'liveness-unknown');
  assert.equal(liveness(t, '  \n'), 'liveness-unknown');
});
