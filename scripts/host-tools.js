// Root tests that start a program the host may lack. Hosted runners and the
// Macs have `ruby`; a Linux validation host may not. Such a test would fail on
// every commit there, so callers leave it out and report it as not run.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const USES_RUBY = /\b(?:spawn|exec)(?:File)?(?:Sync)?\(\s*['"]ruby['"]/;

function hasRuby() {
  return spawnSync('ruby', ['--version'], { stdio: 'ignore' }).status === 0;
}

/**
 * Split test files into those this host can run and those it cannot.
 * `notice` is null when every file can run.
 */
function splitByHostTools(files, { root, available = hasRuby }) {
  const needsRuby = files.filter((file) => {
    const source = path.join(root, file);
    return (
      fs.existsSync(source) && USES_RUBY.test(fs.readFileSync(source, 'utf8'))
    );
  });
  if (!needsRuby.length || available())
    return { runnable: files, blocked: [], notice: null };
  return {
    runnable: files.filter((file) => !needsRuby.includes(file)),
    blocked: needsRuby,
    notice: `this host has no ruby, so ${needsRuby.length} of ${files.length} test file(s) cannot run here; run them on MacStudio1, the M3 or in CI: ${needsRuby.join(' ')}`,
  };
}

module.exports = { splitByHostTools };
