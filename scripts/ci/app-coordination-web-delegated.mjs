// Whether an app recorded in COORDINATION_WEB_DELEGATED still holds no
// coordination secret and defers token assurance to Web. Source is parsed, so
// comments, strings and layout cannot hide or fake a guard option, and every
// workspace module the app runs is followed, so a shared helper that verifies
// tokens is found wherever it is imported.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { COORDINATION_CHAIN_MARKERS } from './app-coordination-inventory.mjs';
import {
  AUTHORITY,
  GUARD,
  moduleOf,
  named,
  nodes,
  program,
  webOptions,
  webProperty,
} from './app-coordination-web-delegated-ast.mjs';
import {
  bridgeShims,
  PRESET,
  pinsWebOptions,
  pinViolations,
  vitestRuns,
} from './app-coordination-web-delegated-checks.mjs';
import { workspaceResolver as resolver } from './workspace-module-resolver.mjs';

export { bridgeShims };

// Every secret, signer and fallback switch of the chain shares this stem.
const SECRET_NAMES = /APP_COORDINATION_/u;
const SOURCE = /\.[cm]?[jt]sx?$/u;
const TEST_FILE = /\.(?:test|spec)\.|\/__tests__\/|\/e2e\//u;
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

const PACKAGE = /^((?:@[^/]+\/)?[^/]+)/u;
const BUILTINS = new Set(builtinModules);

/**
 * The repository resolver as the app's bundle sees it: the Start bridge shims
 * and the preset's `@/` alias for `apps/<app>/src/`. A bare specifier counts
 * as third-party (null) only when it is a runtime built-in or a dependency
 * declared by a package manifest at or above the importing file; anything
 * else that resolves nowhere is unresolved (empty).
 */
export function workspaceResolver(root, app) {
  const base = resolver(root, {
    aliases: bridgeShims(readFileSync(join(root, PRESET), 'utf8')),
  });
  const manifests = new Map();
  const declared = (dir) => {
    if (!manifests.has(dir)) {
      const path = join(root, dir, 'package.json');
      const json = existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8'))
        : {};
      manifests.set(
        dir,
        new Set(
          [
            'dependencies',
            'devDependencies',
            'peerDependencies',
            'optionalDependencies',
          ].flatMap((field) => Object.keys(json[field] ?? {}))
        )
      );
    }
    return manifests.get(dir);
  };
  const thirdParty = (specifier, fromFile) => {
    if (/^(?:node|cloudflare):/u.test(specifier)) return true;
    const name = PACKAGE.exec(specifier)?.[1];
    if (!name || BUILTINS.has(name)) return Boolean(name);
    for (let dir = dirname(fromFile); ; dir = dirname(dir)) {
      if (declared(dir).has(name)) return true;
      if (dir === '.' || dir === dirname(dir)) return false;
    }
  };
  return (specifier, fromFile) => {
    if (specifier.startsWith('@/'))
      return base(`./${specifier.slice(2)}`, `apps/${app}/src/index.ts`);
    const targets = base(specifier, fromFile);
    if (targets !== null) return targets;
    return thirdParty(specifier, fromFile) ? null : [];
  };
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
    if (
      node.type === 'MemberExpression' &&
      node.object.type === 'MetaProperty' &&
      named(node.property, 'glob')
    )
      violations.push(`${file} loads modules by glob`);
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

/**
 * Why `app` cannot stay out of the targets. `files` are its tracked files and
 * its workflow, read through `text`; `resolve(specifier, fromFile)` lists the
 * repository files a workspace, `#` or relative import can load (empty when
 * unresolved). Empty means it may stay out.
 */
export function delegationViolations(entry, files, text, resolve) {
  const { app, guard, guardTest, workflow, workerEntry, vitestConfig } = entry;
  const own = `apps/${app}/`;
  const violations = [];
  const queue = [];
  // A bare specifier that `resolve` places outside the workspace (null) is a
  // third-party package; every other import must resolve. App files are
  // scanned in place, and runtime code never loads an app test file.
  const follow = (from, file) => {
    for (const spec of from) {
      const targets = resolve(spec, file);
      if (targets == null && !/^(?:\.|#|@tuturuuu\/|@\/)/u.test(spec)) continue;
      if (!targets?.length) violations.push(`${file} loads unresolved ${spec}`);
      for (const target of targets ?? [])
        if (!target.startsWith(own)) queue.push(target);
        else if (TEST_FILE.test(target))
          violations.push(`${file} loads the test file ${target}`);
    }
  };
  const tests = files.filter((file) => TEST_FILE.test(file));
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
    for (const head of result.templates ?? []) {
      const dir = normalize(join(dirname(file), head)).replace(/\/+$/u, '');
      if (!`${dir}/`.startsWith(own))
        violations.push(`${file} loads a module named at run time`);
      else if (tests.some((test) => test.startsWith(`${dir}/`)))
        violations.push(`${file} loads a module named at run time over tests`);
    }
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
  for (const path of [workflow, guard, guardTest, workerEntry, vitestConfig])
    if (!files.includes(path)) violations.push(`${app} has no tracked ${path}`);
  violations.push(
    ...pinViolations(entry, files, text, (body) =>
      createHash('sha256').update(body).digest('hex')
    )
  );
  if (
    files.includes(guardTest) &&
    !pinsWebOptions(guardTest, text(guardTest), workerEntry)
  )
    violations.push(`${guardTest} does not pin the Web guard options`);
  if (
    files.includes(vitestConfig) &&
    !vitestRuns(vitestConfig, text(vitestConfig), guardTest)
  )
    violations.push(`${vitestConfig} does not run ${guardTest}`);
  return violations;
}
