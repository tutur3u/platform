// Checks on a Web-delegated app's build and test configuration: its Vite and
// Void configs add no module resolution the scan does not follow, and its
// Worker-entry test runs and pins the guard options.
import { dirname, join, normalize, relative } from 'node:path';
import {
  expectation,
  GUARD,
  literal,
  moduleOf,
  named,
  nodes,
  program,
  webOptions,
} from './app-coordination-web-delegated-ast.mjs';

export const PRESET = 'packages/start-bridge/src/vite/preset.ts';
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

/**
 * The Start bridge shims (`NEXT_SHIMS` in the preset), as repository files.
 * Every bridged app aliases these specifiers, `next/*` also with `.js`.
 */
export function bridgeShims(source) {
  const shims = {};
  for (const [node] of nodes(program(PRESET, source))) {
    if (node.type !== 'VariableDeclarator' || !named(node.id, 'NEXT_SHIMS'))
      continue;
    const map = node.init?.expression ?? node.init;
    for (const property of map?.properties ?? []) {
      const key = literal(property.key) ?? property.key?.name;
      const path = literal(property.value);
      if (!key || !path) continue;
      shims[key] = `packages/start-bridge/src/${path}`;
      if (key.startsWith('next/')) shims[`${key}.js`] = shims[key];
    }
  }
  if (!shims['next/headers']) throw new Error(`${PRESET} lists no shims`);
  return shims;
}

/** `it`/`test` callback bodies reached from the top level through `describe`. */
function testBodies(statements) {
  const bodies = [];
  for (const statement of statements) {
    const call = statement.expression;
    const callback = call?.arguments?.[1];
    if (
      statement.type !== 'ExpressionStatement' ||
      call.type !== 'CallExpression' ||
      call.callee.type !== 'Identifier' ||
      !['ArrowFunctionExpression', 'FunctionExpression'].includes(
        callback?.type
      ) ||
      callback.body.type !== 'BlockStatement'
    )
      continue;
    if (call.callee.name === 'describe')
      bodies.push(...testBodies(callback.body.body));
    else if (['it', 'test'].includes(call.callee.name))
      bodies.push(callback.body);
  }
  return bodies;
}

/** Nodes of a test body outside nested functions, which run only if called. */
function* ownNodes(node) {
  for (const [child] of nodes(node)) {
    if (child !== node && /Function/u.test(child.type)) continue;
    yield child;
  }
}

/** A top-level statement that loads `module`, statically or awaited. */
function loadsAtTopLevel(statement) {
  if (statement.type === 'ImportDeclaration') return statement.source.value;
  const init = statement.declarations?.[0]?.init;
  if (
    statement.type !== 'VariableDeclaration' ||
    init?.type !== 'AwaitExpression'
  )
    return undefined;
  return moduleOf(init.argument);
}

/**
 * The Worker-entry test loads `workerEntry` at the top level, asserts the
 * guard ran, then pins every call's options to 'web', at the top level of one
 * test body that no modifier skips and no return or throw cuts short.
 */
export function pinsWebOptions(file, source, workerEntry) {
  let ast;
  try {
    ast = program(file, source);
  } catch {
    return false;
  }
  for (const [node] of nodes(ast))
    if (node.type === 'Identifier' && TEST_MODIFIERS.has(node.name))
      return false;
  const entry = workerEntry.replace(/\.[cm]?[jt]sx?$/u, '');
  const loadsWorker = ast.body.some((statement) => {
    const from = loadsAtTopLevel(statement);
    return (
      typeof from === 'string' &&
      from.startsWith('.') &&
      normalize(join(dirname(file), from)).replace(/\.[cm]?[jt]sx?$/u, '') ===
        entry
    );
  });
  return (
    loadsWorker &&
    testBodies(ast.body).some((body) => {
      for (const node of ownNodes(body))
        if (['ReturnStatement', 'ThrowStatement'].includes(node.type))
          return false;
      const statements = body.body;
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
          loop.body.type !== 'BlockStatement' ||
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
        return loop.body.body.some(({ expression: call }) => {
          const subject = expectation(call, 'toEqual');
          return (
            subject?.type === 'Identifier' &&
            subject.name === options.name &&
            webOptions(call.arguments[0])
          );
        });
      });
      return ran && pins;
    })
  );
}

/** A vitest `include`/`exclude` glob as a regular expression. */
function globPattern(glob) {
  const escape = (text) => text.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
  let out = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      const slash = glob[index + 2] === '/';
      out += slash ? '(?:[^/]+/)*' : '.*';
      index += slash ? 2 : 1;
    } else if (char === '*') out += '[^/]*';
    else if (char === '?') out += '[^/]';
    else if (char === '{' && glob.indexOf('}', index) > index) {
      const end = glob.indexOf('}', index);
      out += `(?:${glob
        .slice(index + 1, end)
        .split(',')
        .map(escape)
        .join('|')})`;
      index = end;
    } else out += escape(char);
  }
  return new RegExp(`^${out}$`, 'u');
}

/** Whether the app's vitest config runs `testFile` (literal globs only). */
export function vitestRuns(config, source, testFile) {
  let ast;
  try {
    ast = program(config, source);
  } catch {
    return false;
  }
  const path = relative(dirname(config), testFile);
  // A spread or a moved test root changes what runs in ways not modelled.
  for (const [node] of nodes(ast))
    if (
      node.type === 'SpreadElement' ||
      (node.type === 'ObjectProperty' &&
        ['dir', 'root', 'projects', 'workspace'].some((key) =>
          named(node.key, key)
        ))
    )
      return false;
  const globs = (key) =>
    [...nodes(ast)]
      .map(([node]) => node)
      .filter(
        (node) =>
          node.type === 'ObjectProperty' &&
          (node.computed || named(node.key, key))
      )
      .map(({ computed, value }) =>
        !computed &&
        value.type === 'ArrayExpression' &&
        value.elements.every((element) => element?.type === 'StringLiteral')
          ? value.elements.map(({ value: glob }) => glob)
          : null
      );
  const include = globs('include');
  const exclude = globs('exclude');
  return (
    include.length === 1 &&
    ![...include, ...exclude].includes(null) &&
    // Negation and character classes are not modelled.
    ![...include, ...exclude].flat().some((glob) => /[![\]]/u.test(glob)) &&
    include[0].some((glob) => globPattern(glob).test(path)) &&
    !exclude.flat().some((glob) => globPattern(glob).test(path))
  );
}

/**
 * Build configs pinned by content. Vite, Void, vitest and TypeScript configs
 * decide what a bundle resolves, so instead of modelling them the scan relies
 * on reviewed copies: `pinned` maps each to its sha256, every such config at
 * the app root must be pinned, and so must every file a pinned file imports
 * by relative path. A change fails until it is reviewed and pinned again.
 */
const ROOT_CONFIG =
  /^(?:(?:vite|void|vitest)\.config\.[cm]?[jt]s|tsconfig(?:\.[\w-]+)?\.json)$/u;

export function pinViolations({ app, pinned = {} }, files, text, sha256) {
  const violations = [];
  const own = `apps/${app}/`;
  for (const file of files)
    if (file.startsWith(own) && ROOT_CONFIG.test(file.slice(own.length)))
      if (!Object.hasOwn(pinned, file))
        violations.push(`${file} is a build config that is not pinned`);
  for (const [file, digest] of Object.entries(pinned)) {
    let body;
    try {
      body = text(file);
    } catch {
      body = undefined;
    }
    if (typeof body !== 'string') {
      violations.push(`pinned ${file} is missing`);
      continue;
    }
    if (sha256(body) !== digest)
      violations.push(
        `pinned ${file} changed: review what it resolves for ${app}, then pin its new sha256`
      );
    if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
    let ast;
    try {
      ast = program(file, body);
    } catch {
      violations.push(`pinned ${file} cannot be parsed`);
      continue;
    }
    for (const [node] of nodes(ast)) {
      const from = moduleOf(node);
      if (typeof from === 'object' || from === '?')
        violations.push(`pinned ${file} loads a module named at run time`);
      if (typeof from !== 'string' || !from.startsWith('.')) continue;
      const target = normalize(join(dirname(file), from));
      const candidates = ['', '.ts', '.mts', '.mjs', '.js', '.json'].map(
        (extension) => target + extension
      );
      if (!candidates.some((candidate) => Object.hasOwn(pinned, candidate)))
        violations.push(`pinned ${file} loads unpinned ${target}`);
    }
  }
  return violations;
}
