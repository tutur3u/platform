// Which `node --test` files cannot see the output of a workspace build.

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_SUPPLEMENTAL_PATHS } = require('../run-script-tests.js');

// CI runs these after `bun install` alone.
const ROOTS = ['scripts/', 'plugins/', '.github/actions/'];
const LISTED = new Set(DEFAULT_SUPPLEMENTAL_PATHS);

const SPECIFIER =
  /\b(?:from|import|require\s*\(|import\s*\()\s*(['"`])(.*?)\1/g;
const COMPUTED_IMPORT = /\b(?:import|require)\s*\(\s*[^'"`\s]/;
const BUILD_OUTPUT = /\bdist\b|\.(?:turbo|next|output|open-next)\b/;
// These can load or start code that the imports do not show.
const INDIRECT = /^node:(?:child_process|module|vm|worker_threads)$/;

/** The text of a file, or `null` when the path is missing or a directory. */
function readSource(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) return null;
    throw error;
  }
}

/**
 * Whether the test and every file it imports use only Node's own modules and
 * relative imports, start no process and name no build output. Anything unclear
 * counts as reading build output.
 */
function readsOnlySource(root, test) {
  const seen = new Set();
  const queue = [path.join(root, test)];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readSource(file);
    if (source === null) return false;
    if (BUILD_OUTPUT.test(source) || COMPUTED_IMPORT.test(source)) return false;
    for (const [, , specifier] of source.matchAll(SPECIFIER)) {
      if (/^\.{1,2}\//.test(specifier))
        queue.push(path.resolve(path.dirname(file), specifier));
      else if (!specifier.startsWith('node:') || INDIRECT.test(specifier))
        return false;
    }
  }
  return true;
}

function isBuildFreeTest(root, file) {
  return (
    LISTED.has(file) ||
    ROOTS.some((prefix) => file.startsWith(prefix)) ||
    readsOnlySource(root, file)
  );
}

module.exports = { isBuildFreeTest };
