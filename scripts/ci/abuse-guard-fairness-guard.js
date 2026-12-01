#!/usr/bin/env node
// apps/abuse-guard/src/worker.ts rejects every `replay` and `integrity` RPC
// that omits `fairness` or `fairness.principal` with `400 bad_request`, which
// causes fail-closed routes to answer 503.
//
// Scope: tracked, non-test JS/TS files under apps/ and packages/, excluding
// the abuse-guard Worker itself and the shared abuse-guard client/selector
// internals. Every call to getUpstashRestRedisClient, selectAbuseGuard, or
// createAbuseGuardClient targeting the `replay` or `integrity` family must
// provide a fairness identity with both `source` and `principal`.
//
// Run `node scripts/ci/abuse-guard-fairness-guard.js` for a report.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const parser = require('@babel/parser');

const PRINCIPAL_FAMILIES = new Set(['replay', 'integrity']);
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST =
  /(?:\.(?:test|spec)\.[^/]+$|\.test-fixture\.[^/]+$|\/__tests__\/|\/test-fixtures\/)/;
const EXEMPT_PREFIXES = [
  'apps/abuse-guard/',
  'packages/utils/src/abuse-guard/',
];
const EXEMPT_FILES = new Set(['packages/utils/src/upstash-rest.ts']);

function inScope(file) {
  return (
    /^(?:apps|packages)\//.test(file) &&
    SOURCE.test(file) &&
    !TEST.test(file) &&
    !EXEMPT_FILES.has(file) &&
    !EXEMPT_PREFIXES.some((prefix) => file.startsWith(prefix))
  );
}

function trackedCandidates(root) {
  try {
    return execFileSync(
      'git',
      [
        'grep',
        '-l',
        '-z',
        '-E',
        'getUpstashRestRedisClient|selectAbuseGuard|createAbuseGuardClient',
        '--',
        'apps',
        'packages',
      ],
      { cwd: root, encoding: 'utf8' }
    )
      .split('\0')
      .filter(Boolean);
  } catch (error) {
    if (error.status === 1) return [];
    throw error;
  }
}

function unwrapExpr(node) {
  let cur = node;
  while (
    cur &&
    (cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion' ||
      cur.type === 'ParenthesizedExpression')
  ) {
    cur = cur.expression;
  }
  return cur;
}

function resolveString(node, constants) {
  const cur = unwrapExpr(node);
  if (!cur) return null;
  if (cur.type === 'StringLiteral') return cur.value;
  if (cur.type === 'TemplateLiteral') {
    let out = '';
    for (let i = 0; i < cur.quasis.length; i += 1) {
      out += cur.quasis[i].value.cooked ?? '';
      if (i < cur.expressions.length) {
        const part = resolveString(cur.expressions[i], constants);
        if (part === null) return null;
        out += part;
      }
    }
    return out;
  }
  if (cur.type === 'BinaryExpression' && cur.operator === '+') {
    const left = resolveString(cur.left, constants);
    const right = resolveString(cur.right, constants);
    return left !== null && right !== null ? left + right : null;
  }
  if (cur.type === 'Identifier' && constants.has(cur.name)) {
    return constants.get(cur.name);
  }
  return null;
}

function propKeyName(prop) {
  if (!prop || prop.type !== 'ObjectProperty') return null;
  if (!prop.computed && prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'StringLiteral') return prop.key.value;
  return null;
}

function findObjectProperty(obj, name) {
  const unwrapped = unwrapExpr(obj);
  if (!unwrapped || unwrapped.type !== 'ObjectExpression') return null;
  for (const prop of unwrapped.properties) {
    if (propKeyName(prop) === name) return prop;
  }
  return null;
}

function isDefinitelyMissingOrBlank(node, constants) {
  const cur = unwrapExpr(node);
  if (!cur) return true;
  if (cur.type === 'NullLiteral') return true;
  if (cur.type === 'Identifier' && cur.name === 'undefined') return true;
  if (cur.type === 'UnaryExpression' && cur.operator === 'void') return true;
  const literal = resolveString(cur, constants);
  if (literal !== null && literal.trim() === '') return true;
  return false;
}

function isValidPrincipalFairness(node, constants) {
  const cur = unwrapExpr(node);
  if (!cur || isDefinitelyMissingOrBlank(cur, constants)) return false;
  if (cur.type === 'ObjectExpression') {
    const hasSpread = cur.properties.some((p) => p.type === 'SpreadElement');
    const sourceProp = findObjectProperty(cur, 'source');
    const principalProp = findObjectProperty(cur, 'principal');
    if (sourceProp && isDefinitelyMissingOrBlank(sourceProp.value, constants)) {
      return false;
    }
    if (
      principalProp &&
      isDefinitelyMissingOrBlank(principalProp.value, constants)
    ) {
      return false;
    }
    if (!hasSpread && (!sourceProp || !principalProp)) return false;
    return true;
  }
  return true;
}

function calleeName(callee) {
  const cur = unwrapExpr(callee);
  if (!cur) return null;
  if (cur.type === 'Identifier') return cur.name;
  if (
    cur.type === 'MemberExpression' &&
    !cur.computed &&
    cur.property.type === 'Identifier'
  ) {
    return cur.property.name;
  }
  return null;
}

function walk(node, visit, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  visit(node, ancestors);
  ancestors.push(node);
  for (const key of Object.keys(node)) {
    if (
      key === 'loc' ||
      key === 'start' ||
      key === 'end' ||
      key === 'extra' ||
      key === 'tokens' ||
      key === 'comments'
    ) {
      continue;
    }
    const child = node[key];
    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item.type === 'string') walk(item, visit, ancestors);
      }
    } else if (child && typeof child.type === 'string') {
      walk(child, visit, ancestors);
    }
  }
  ancestors.pop();
}

function isFunctionNode(node) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'ObjectMethod' ||
    node.type === 'ClassMethod'
  );
}

function scopeHasValidWithFairness(scopeNode, constants) {
  let found = false;
  walk(scopeNode, (node) => {
    if (found || node.type !== 'CallExpression') return;
    if (calleeName(node.callee) !== 'withFairness') return;
    if (
      node.arguments.length >= 1 &&
      isValidPrincipalFairness(node.arguments[0], constants)
    ) {
      found = true;
    }
  });
  return found;
}

function analyzeSource(file, source) {
  const ast = parser.parse(source, {
    sourceType: 'unambiguous',
    plugins: ['typescript', 'jsx', 'decorators-legacy', 'importAttributes'],
  });

  const constants = new Map();
  walk(ast, (node) => {
    if (node.type !== 'VariableDeclaration' || node.kind !== 'const') return;
    for (const decl of node.declarations) {
      if (decl.id.type === 'Identifier' && decl.init) {
        const val = resolveString(decl.init, constants);
        if (val !== null) constants.set(decl.id.name, val);
      }
    }
  });

  const violations = [];
  walk(ast, (node, ancestors) => {
    if (node.type !== 'CallExpression') return;
    const name = calleeName(node.callee);
    const line = node.loc?.start.line ?? 0;

    if (name === 'getUpstashRestRedisClient') {
      const arg = unwrapExpr(node.arguments[0]);
      if (!arg || arg.type !== 'ObjectExpression') return;
      const familyProp = findObjectProperty(arg, 'family');
      if (!familyProp) return;
      const family = resolveString(familyProp.value, constants);
      if (!family || !PRINCIPAL_FAMILIES.has(family)) return;
      const fairnessProp = findObjectProperty(arg, 'fairness');
      if (
        !fairnessProp ||
        !isValidPrincipalFairness(fairnessProp.value, constants)
      ) {
        violations.push({
          file,
          line,
          family,
          callee: name,
          reason: `${name}({ family: '${family}' }) requires fairness with non-empty source and principal`,
        });
      }
      return;
    }

    if (name === 'selectAbuseGuard') {
      const family = resolveString(node.arguments[0], constants);
      if (!family || !PRINCIPAL_FAMILIES.has(family)) return;
      let enclosing = ast;
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        if (isFunctionNode(ancestors[i])) {
          enclosing = ancestors[i];
          break;
        }
      }
      if (!scopeHasValidWithFairness(enclosing, constants)) {
        violations.push({
          file,
          line,
          family,
          callee: name,
          reason: `${name}('${family}') requires client.withFairness({ source, principal })`,
        });
      }
      return;
    }

    if (name === 'createAbuseGuardClient') {
      const arg = unwrapExpr(node.arguments[0]);
      if (!arg || arg.type !== 'ObjectExpression') return;
      const familyProp = findObjectProperty(arg, 'family');
      if (!familyProp) return;
      const family = resolveString(familyProp.value, constants);
      if (!family || !PRINCIPAL_FAMILIES.has(family)) return;
      const fairnessProp = findObjectProperty(arg, 'fairness');
      let enclosing = ast;
      for (let i = ancestors.length - 1; i >= 0; i -= 1) {
        if (isFunctionNode(ancestors[i])) {
          enclosing = ancestors[i];
          break;
        }
      }
      const hasInline =
        fairnessProp && isValidPrincipalFairness(fairnessProp.value, constants);
      if (!hasInline && !scopeHasValidWithFairness(enclosing, constants)) {
        violations.push({
          file,
          line,
          family,
          callee: name,
          reason: `${name}({ family: '${family}' }) requires fairness with non-empty source and principal`,
        });
      }
    }
  });

  return violations;
}

function findViolations({ root, files = trackedCandidates(root) }) {
  const violations = [];
  for (const rawFile of files) {
    const file = rawFile.split(path.sep).join('/');
    if (!inScope(file)) continue;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    violations.push(...analyzeSource(file, source));
  }
  return violations.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)
  );
}

module.exports = {
  PRINCIPAL_FAMILIES,
  analyzeSource,
  findViolations,
  inScope,
};

if (require.main === module) {
  const violations = findViolations({ root: path.resolve(__dirname, '../..') });
  for (const v of violations) {
    console.error(`${v.file}:${v.line}: ${v.reason}`);
  }
  process.exitCode = violations.length ? 1 : 0;
}
