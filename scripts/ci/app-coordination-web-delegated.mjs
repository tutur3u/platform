// Whether an app recorded in COORDINATION_WEB_DELEGATED still holds no
// coordination secret and defers token assurance to Web. Source is parsed, so
// comments, strings and layout cannot hide or fake a guard option, and every
// workspace module the app runs is followed, so a shared helper that verifies
// tokens is found wherever it is imported.
import { dirname, join, normalize } from 'node:path';
import { parse } from '@babel/parser';
import { COORDINATION_CHAIN_MARKERS } from './app-coordination-inventory.mjs';
import { workspaceResolver } from './workspace-module-resolver.mjs';

export { workspaceResolver };

// Every secret, signer and fallback switch of the chain shares this stem.
const SECRET_NAMES = /APP_COORDINATION_/u;
const SOURCE = /\.[cm]?[jt]sx?$/u;
const TEST_FILE = /\.(?:test|spec)\.|\/__tests__\/|\/e2e\//u;
const GUARD = 'guardApiProxyRequest';
const GUARD_MODULE = '@tuturuuu/utils/api-proxy-guard';
// Names that sign or verify an app token, or wrap a call that does. The guard
// defaults to local assurance, so only the recorded guard may call it, once.
const VERIFIERS = new Set([
  GUARD,
  'createAppCoordinationToken',
  'createAppSessionToken',
  'createFunctionProxy',
  'createSignedAccessToken',
  'enforceRequiredMfaRequest',
  'getServerTokenSecretCandidates',
  'getSatelliteAppSessionUser',
  'refreshAppSessionForRequest',
  'resolveCoordinationSecrets',
  'resolveServerTokenSecrets',
  'verifyAppCoordinationToken',
  'verifyAppSessionRequest',
  'verifyProxyAssurance',
  'verifySignedAccessToken',
]);
// Modules on the chain, named so the report says which import pulled it in.
const CHAIN_MODULES =
  /^@tuturuuu\/(?:auth|satellite)(?:\/|$)|^@tuturuuu\/start-bridge\/function-proxy$|^@tuturuuu\/utils\/(?:api-proxy-assurance|app-coordination-token|signed-access-token|required-mfa-[\w-]+|ai-consent-session|session-assurance-transfer)$/u;
const AUTHORITY = 'assuranceAuthority';
const TEST_MODIFIERS = new Set([
  'skip',
  'skipIf',
  'runIf',
  'todo',
  'only',
  'fails',
  'xit',
  'xtest',
  'xdescribe',
  'fit',
  'fdescribe',
]);

function program(file, source) {
  return parse(source, {
    sourceType: 'module',
    plugins: [
      'typescript',
      ...(/x$/u.test(file) ? ['jsx'] : []),
      'decorators-legacy',
    ],
  }).program;
}

/** Every node with its parent, depth first. */
function* nodes(node, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  yield [node, parent];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child === 'object') yield* nodes(child, node);
  }
}

const named = (node, name) =>
  (node?.type === 'Identifier' && node.name === name) ||
  (node?.type === 'StringLiteral' && node.value === name);
const literal = (node) =>
  node?.type === 'StringLiteral'
    ? node.value
    : node?.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0]?.value.cooked
      : undefined;
/** `assuranceAuthority: 'web'` written as a plain, non-computed property. */
const webProperty = (node) =>
  node?.type === 'ObjectProperty' &&
  !node.computed &&
  !node.shorthand &&
  named(node.key, AUTHORITY) &&
  node.value.type === 'StringLiteral' &&
  node.value.value === 'web';
/** An object literal with no spread whose only authority is 'web'. */
const webOptions = (node) =>
  node?.type === 'ObjectExpression' &&
  node.properties.every((property) => property.type === 'ObjectProperty') &&
  node.properties.filter(webProperty).length === 1;

/**
 * A run-time specifier: a string; `{ template }` for a template whose fixed
 * head is a relative directory (ending in `/`) and whose later parts never
 * climb, checked against the app's own tree by the caller; or '?' for
 * anything else built at run time.
 */
function specifier(node) {
  const value = literal(node);
  if (value !== undefined) return value;
  if (node?.type !== 'TemplateLiteral') return '?';
  const [head, ...rest] = node.quasis.map((quasi) => quasi.value.cooked ?? '');
  return /^\.\.?\//u.test(head) &&
    head.endsWith('/') &&
    !rest.some((part) => part.includes('..'))
    ? { template: head }
    : '?';
}

/** The module a node loads at run time, or undefined. Types load nothing. */
function moduleOf(node) {
  switch (node.type) {
    case 'ImportDeclaration':
      return node.importKind === 'type' ||
        (node.specifiers.length > 0 &&
          node.specifiers.every((part) => part.importKind === 'type'))
        ? undefined
        : node.source.value;
    case 'ExportNamedDeclaration':
    case 'ExportAllDeclaration':
      return node.exportKind === 'type' ? undefined : node.source?.value;
    case 'ImportExpression':
      return specifier(node.source);
    case 'CallExpression':
      return node.callee.type === 'Import' || named(node.callee, 'require')
        ? specifier(node.arguments[0])
        : undefined;
    case 'TSImportEqualsDeclaration':
      return node.moduleReference.type === 'TSExternalModuleReference'
        ? node.moduleReference.expression.value
        : undefined;
    default:
      return undefined;
  }
}

/**
 * What one parsed file does that keeps its app on the chain, and the modules
 * it loads. `role` is 'guard', 'app', 'test' or 'workspace' (a reached module).
 */
function scan(file, source, role) {
  let ast;
  try {
    ast = program(file, source);
  } catch (error) {
    return { violations: [`${file} cannot be parsed: ${error.message}`] };
  }
  const violations = [];
  const imports = [];
  const templates = [];
  let authorities = 0;
  let webAuthorities = 0;
  let guardImports = 0;
  let guardCalls = 0;
  let guardReferences = 0;
  for (const [node, parent] of nodes(ast)) {
    if (webProperty(node)) webAuthorities++;
    if (
      named(node, AUTHORITY) ||
      (node.type === 'TemplateElement' && node.value.cooked === AUTHORITY)
    )
      authorities++;
    if (role === 'test') continue;
    const from = moduleOf(node);
    if (typeof from === 'object' && role === 'app')
      templates.push(from.template);
    else if (from === '?' || typeof from === 'object')
      violations.push(`${file} loads a module named at run time`);
    else if (from && CHAIN_MODULES.test(from))
      violations.push(`${file} imports the coordination chain (${from})`);
    else if (from === GUARD_MODULE) {
      const exact =
        role === 'guard' &&
        node.type === 'ImportDeclaration' &&
        node.specifiers.length === 1 &&
        node.specifiers[0].type === 'ImportSpecifier' &&
        named(node.specifiers[0].imported, GUARD) &&
        node.specifiers[0].local.name === GUARD;
      if (exact) guardImports++;
      else violations.push(`${file} loads the API guard (${node.type})`);
    } else if (from) imports.push(from);
    if (node.type !== 'Identifier' || !VERIFIERS.has(node.name)) continue;
    if (node.name !== GUARD || role !== 'guard') {
      violations.push(`${file} reaches token verification (${node.name})`);
      continue;
    }
    if (parent?.type === 'ImportSpecifier') continue;
    guardReferences++;
    const [request, options, ...rest] = parent?.arguments ?? [];
    if (
      parent?.type === 'CallExpression' &&
      parent.callee === node &&
      request &&
      request.type !== 'SpreadElement' &&
      rest.length === 0 &&
      webOptions(options)
    )
      guardCalls++;
  }
  if (authorities !== webAuthorities)
    violations.push(`${file} sets ${AUTHORITY} other than a literal 'web'`);
  if (
    role === 'guard' &&
    (guardImports !== 1 || guardReferences !== 1 || guardCalls !== 1)
  )
    violations.push(`${file} does not delegate assurance to Web`);
  return { violations, imports, templates };
}

/** A call `expect(<name>).<matcher>(...)`, or undefined. */
function expectation(node, matcher) {
  return node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    named(node.callee.property, matcher) &&
    node.callee.object.type === 'CallExpression' &&
    named(node.callee.object.callee, 'expect')
    ? node.callee.object.arguments[0]
    : undefined;
}

/**
 * The Worker-entry test asserts the guard ran, then pins every call's options
 * to 'web', in one test body that no modifier skips.
 */
function pinsWebOptions(file, source) {
  let ast;
  try {
    ast = program(file, source);
  } catch {
    return false;
  }
  let pinned = false;
  for (const [node] of nodes(ast)) {
    if (node.type === 'Identifier' && TEST_MODIFIERS.has(node.name))
      return false;
    if (node.type !== 'BlockStatement') continue;
    const statements = node.body;
    const ran = statements.some((statement) => {
      const call = statement.expression;
      return (
        named(expectation(call, 'toHaveBeenCalledTimes'), GUARD) &&
        call.arguments[0]?.type === 'NumericLiteral' &&
        call.arguments[0].value > 0
      );
    });
    const pins = statements.some((loop) => {
      if (
        loop.type !== 'ForOfStatement' ||
        loop.right.type !== 'MemberExpression' ||
        !named(loop.right.property, 'calls') ||
        loop.right.object.type !== 'MemberExpression' ||
        !named(loop.right.object.property, 'mock') ||
        !named(loop.right.object.object, GUARD)
      )
        return false;
      // `for (const [request, options] of ...)`: the guard's second argument.
      const pattern = loop.left.declarations?.[0]?.id;
      const options =
        pattern?.type === 'ArrayPattern' ? pattern.elements[1] : undefined;
      if (options?.type !== 'Identifier') return false;
      return [...nodes(loop.body)].some(([call]) => {
        const subject = expectation(call, 'toEqual');
        return (
          subject?.type === 'Identifier' &&
          subject.name === options.name &&
          webOptions(call.arguments[0])
        );
      });
    });
    if (ran && pins) pinned = true;
  }
  return pinned;
}

/**
 * Why `app` cannot stay out of the targets. `files` are its tracked files and
 * its workflow, read through `text`; `resolve(specifier, fromFile)` lists the
 * repository files a workspace, `#` or relative import can load (empty when
 * unresolved). Empty means it may stay out.
 */
export function delegationViolations(entry, files, text, resolve) {
  const { app, guard, guardTest, workflow } = entry;
  const own = `apps/${app}/`;
  const violations = [];
  const queue = [];
  const follow = (from, file) => {
    for (const spec of from) {
      if (!/^(?:\.|#|@tuturuuu\/)/u.test(spec)) continue;
      const targets = resolve(spec, file) ?? [];
      if (targets.length === 0)
        violations.push(`${file} loads unresolved ${spec}`);
      for (const target of targets)
        if (!target.startsWith(own)) queue.push(target);
    }
  };
  const raw = (file, body) => {
    if (SECRET_NAMES.test(body))
      violations.push(`${file} names a coordination secret`);
    if (COORDINATION_CHAIN_MARKERS.test(body))
      violations.push(`${file} names the coordination chain`);
  };
  for (const file of files) {
    const body = text(file);
    raw(file, body);
    if (!SOURCE.test(file)) continue;
    const role =
      file === guard ? 'guard' : TEST_FILE.test(file) ? 'test' : 'app';
    const result = scan(file, body, role);
    violations.push(...result.violations);
    if (role === 'test') continue;
    follow(result.imports ?? [], file);
    for (const head of result.templates ?? [])
      if (!normalize(join(dirname(file), `${head}x`)).startsWith(own))
        violations.push(`${file} loads a module named at run time`);
  }
  const reached = new Set();
  while (queue.length > 0) {
    const file = queue.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    const body = text(file);
    raw(file, body);
    if (!SOURCE.test(file)) continue;
    const result = scan(file, body, 'workspace');
    violations.push(...result.violations);
    follow(result.imports ?? [], file);
  }
  for (const required of [workflow, guard, guardTest])
    if (!files.includes(required))
      violations.push(`${app} has no tracked ${required}`);
  if (files.includes(guardTest) && !pinsWebOptions(guardTest, text(guardTest)))
    violations.push(`${guardTest} does not pin the Web guard options`);
  return violations;
}
