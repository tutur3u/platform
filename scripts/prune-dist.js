#!/usr/bin/env node

// Remove outputs in `dist` whose source in `src` no longer exists. tsc leaves
// them behind, importers still resolve them, and Turbo would cache them. Files
// with a source stay, because another process may be reading them.

const fs = require('node:fs');
const path = require('node:path');

const OUTPUT = /\.(?:[cm]?[jt]sx?|json)(?:\.map)?$/;

// What tsc emits for one source. Declaration files emit nothing, and package
// builds do not set allowJs.
function outputsOf(source) {
  if (source.endsWith('.json')) return [source];
  const match = /^(.*)\.([cm]?)tsx?$/.exec(source);
  if (!match || /\.d\.[cm]?ts$/.test(source)) return [];
  const [, stem, kind] = match;
  return [`${stem}.${kind}js`, `${stem}.d.${kind}ts`].flatMap((file) => [
    file,
    `${file}.map`,
  ]);
}

function files(directory) {
  return fs
    .readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(directory, path.join(entry.parentPath, entry.name))
    );
}

function pruneDist(packageDir) {
  const dist = path.join(packageDir, 'dist');
  const src = path.join(packageDir, 'src');
  if (!fs.existsSync(dist) || !fs.existsSync(src)) return [];
  const expected = new Set(files(src).flatMap(outputsOf));
  const removed = files(dist).filter(
    (file) => OUTPUT.test(file) && !expected.has(file)
  );
  for (const file of removed) fs.rmSync(path.join(dist, file), { force: true });
  return removed;
}

if (require.main === module) pruneDist(process.cwd());

module.exports = { pruneDist };
