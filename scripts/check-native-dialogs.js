#!/usr/bin/env node

const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { parse } = require('@babel/parser');
const { readGitTree } = require('./check-changed/committed-tree.js');
const { BASELINE, isScannedFile } = require('./check-native-dialogs/scope.js');
const { mailNodeScopes } = require('./ci/mail-node-scopes.mjs');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIALOGS = new Set(['alert', 'confirm', 'prompt']);
const GLOBALS = new Set(['window', 'globalThis', 'self']);
const MENTION = /\b(?:alert|confirm|prompt)\b|\\u/;
const WRAPPERS = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
  'ParenthesizedExpression',
]);

function unwrap(node) {
  while (WRAPPERS.has(node.type)) node = node.expression;
  return node;
}

function propertyName(node) {
  if (!node.computed) return node.property.name;
  if (node.property.type === 'Literal') return node.property.value;
  if (
    node.property.type === 'TemplateLiteral' &&
    node.property.expressions.length === 0
  ) {
    return node.property.quasis[0].value.cooked;
  }
}

function isNativeDialog(callee, scopes) {
  const node = unwrap(callee);
  if (node.type === 'Identifier') {
    return DIALOGS.has(node.name) && !scopes.resolve(node);
  }
  if (node.type !== 'MemberExpression') return false;
  const object = unwrap(node.object);
  return (
    object.type === 'Identifier' &&
    GLOBALS.has(object.name) &&
    !scopes.resolve(object) &&
    DIALOGS.has(propertyName(node))
  );
}

function findDialogSites(source, file) {
  const ast = parse(source, {
    sourceType: 'unambiguous',
    errorRecovery: true,
    plugins: [
      'estree',
      'typescript',
      ...(/\.[cm]?[jt]sx$/.test(file) ? ['jsx'] : []),
      'decorators-legacy',
    ],
  });
  const scopes = mailNodeScopes(ast.program);
  const lines = source.split('\n');
  const normalize = (value) => value.trim().replace(/\s+/g, ' ');
  const sites = [];
  function visit(node, owner = '') {
    if (!node || typeof node.type !== 'string') return;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ClassDeclaration' ||
      node.type === 'VariableDeclarator' ||
      node.type === 'MethodDefinition'
    ) {
      const name = node.id?.name ?? node.key?.name;
      if (name) owner = `${owner}/${name}`;
    }
    if (node.type === 'CallExpression' && isNativeDialog(node.callee, scopes)) {
      const line = node.callee.loc.start.line;
      const hash = createHash('sha256')
        .update(
          JSON.stringify([
            owner,
            normalize(lines[line - 1]),
            normalize(source.slice(node.start, node.end)),
          ])
        )
        .digest('hex');
      sites.push({ line, hash });
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key.endsWith('Comments')) continue;
      if (Array.isArray(value)) value.forEach((child) => visit(child, owner));
      else visit(value, owner);
    }
  }
  visit(ast.program);
  return sites;
}

function findNativeDialogCalls(source, file = 'source.tsx') {
  return findDialogSites(source, file).map(({ line }) => line);
}

function workingFiles(rootDir) {
  return execFileSync(
    'git',
    [
      '-C',
      rootDir,
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      'apps',
      'packages',
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
    .split('\0')
    .filter(Boolean);
}

function* readWorkingSources(files, readText) {
  for (const file of files) {
    try {
      yield [file, readText(file)];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function scanNativeDialogs({
  rootDir = ROOT_DIR,
  commit,
  snapshot = commit ? readGitTree(rootDir, commit) : null,
  files = snapshot?.findTextFiles('alert|confirm|prompt|\\\\u', [
    'apps',
    'packages',
  ]) ?? workingFiles(rootDir),
  readText = snapshot?.readText ??
    ((file) => fs.readFileSync(path.join(rootDir, file), 'utf8')),
} = {}) {
  const selected = [...new Set(files.filter(isScannedFile))].sort();
  const sources =
    snapshot && readText === snapshot.readText
      ? snapshot.readTextFiles(selected)
      : readWorkingSources(selected, readText);
  const found = {};
  for (const [file, source] of sources) {
    if (source === null || !MENTION.test(source)) continue;
    try {
      const sites = findDialogSites(source, file);
      if (sites.length) found[file] = sites;
    } catch (error) {
      throw new Error(
        `Cannot inspect native dialogs in ${file}: ${error.message}`,
        {
          cause: error,
        }
      );
    }
  }
  return found;
}

function baselineSites(baseline) {
  if (!Array.isArray(baseline))
    throw new Error(`${BASELINE} must list call sites`);
  const sites = new Map();
  for (const entry of baseline) {
    const { file, hash, reason, task } = entry;
    const key = `${file}:${hash}`;
    if (
      typeof file !== 'string' ||
      !isScannedFile(file) ||
      typeof hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(hash) ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      !Number.isSafeInteger(task) ||
      task <= 0 ||
      sites.has(key)
    ) {
      throw new Error(
        `Invalid or duplicate call-site exception in ${BASELINE}: ${key}`
      );
    }
    sites.set(key, entry);
  }
  return sites;
}

function compareWithBaseline(found, baseline, previous) {
  const allowed = baselineSites(baseline);
  const errors = [];
  if (previous !== undefined) {
    const previousSites = baselineSites(previous);
    for (const [key, { file }] of allowed) {
      if (!previousSites.has(key)) {
        errors.push(`${file}: ${BASELINE} cannot add a call-site exception`);
      }
    }
  }
  for (const [file, sites] of Object.entries(found)) {
    for (const { line, hash } of sites) {
      if (!allowed.delete(`${file}:${hash}`)) {
        errors.push(
          `${file}:${line} calls a native dialog. Use the shared dialog from @tuturuuu/ui.`
        );
      }
    }
  }
  for (const { file, hash } of allowed.values()) {
    errors.push(
      `${file}: remove the unused call-site exception ${hash.slice(0, 12)} from ${BASELINE}`
    );
  }
  return errors;
}

function readBaseline(rootDir = ROOT_DIR, snapshot) {
  const source = snapshot
    ? snapshot.readText(BASELINE)
    : fs.readFileSync(path.join(rootDir, BASELINE), 'utf8');
  if (source === null) throw new Error(`Missing ${BASELINE}`);
  return JSON.parse(source);
}

function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      commit: { type: 'string', multiple: true },
      base: { type: 'string' },
    },
  });
  const base =
    values.base && readGitTree(ROOT_DIR, values.base).readText(BASELINE);
  const previous = base ? JSON.parse(base) : undefined;
  let failed = false;
  for (const commit of values.commit ?? [undefined]) {
    const snapshot = commit ? readGitTree(ROOT_DIR, commit) : null;
    const errors = compareWithBaseline(
      scanNativeDialogs({ snapshot }),
      readBaseline(ROOT_DIR, snapshot),
      previous
    );
    if (errors.length) {
      failed = true;
      console.error(errors.join('\n'));
    }
  }
  if (!failed) console.log('No new native browser dialog call sites');
  return failed ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = {
  compareWithBaseline,
  findNativeDialogCalls,
  isScannedFile,
  readBaseline,
  scanNativeDialogs,
};
