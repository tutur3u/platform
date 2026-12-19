// GH-1656: the production wiring of the web-vinext rollback floor guard.
// main() runs only in a hosted Actions job (hostedPublishToken asserts the
// github-hosted runner and asks gh for the protected environment), so this
// test pins its two guard injections structurally. The operator rollback's
// restoreWebVersion and the publish's publishFamilies must each receive
// vinextRollbackGuard({ provider, token: env.GH_TOKEN }) with the provider
// that writer uses. Every mention of the writers and the guard in the whole
// file is accounted for, so an alias, a second call site, a shadowing
// binding, an options spread or a re-bound provider or env is a finding.
// The accepted shapes are pinned on purpose: an equivalent rewrite (say
// env['GH_TOKEN'], or the guard hoisted into a const) fails closed here and
// needs this test updated with it. web-vinext-rollback-guard.test.mjs
// covers what the guard decides; this covers that main() hands it over.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'acorn';

const SOURCE = readFileSync(
  new URL('./web-vinext-hosted-publish.mjs', import.meta.url),
  'utf8'
);
const GUARD = 'vinextRollbackGuard';
const GUARD_MODULE = './web-vinext-rollback-guard.mjs';

/** Visits every node with its parent and the parent's key holding it. */
function walk(node, visit, parent = null, key = null) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent, key);
  for (const [field, value] of Object.entries(node))
    if (Array.isArray(value))
      for (const child of value) walk(child, visit, node, field);
    else if (value && typeof value.type === 'string')
      walk(value, visit, node, field);
}

function nodes(root, predicate) {
  const found = [];
  walk(root, (node, parent, key) => {
    if (predicate(node, parent, key)) found.push(node);
  });
  return found;
}

/** Every Identifier node spelled `name`, with how it is used. */
function mentions(root, name) {
  const found = [];
  walk(root, (node, parent, key) => {
    if (node.type !== 'Identifier' || node.name !== name) return;
    let role = 'other';
    if (parent?.type === 'ImportSpecifier') role = 'import';
    else if (parent?.type === 'FunctionDeclaration' && key === 'id')
      role = 'declaration';
    else if (parent?.type === 'CallExpression' && key === 'callee')
      role = 'call';
    found.push({ node, parent, role });
  });
  return found;
}

/** Names bound by a declaration pattern. */
function patternNames(pattern) {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((prop) =>
        patternNames(prop.type === 'RestElement' ? prop.argument : prop.value)
      );
    case 'ArrayPattern':
      return pattern.elements.flatMap(patternNames);
    case 'AssignmentPattern':
      return patternNames(pattern.left);
    case 'RestElement':
      return patternNames(pattern.argument);
    default:
      return [];
  }
}

/** Every binding of `name` declared at or under root, by declaring node. */
function bindings(root, name) {
  const found = [];
  walk(root, (node) => {
    const bound = [];
    if (node.type === 'VariableDeclarator')
      bound.push(...patternNames(node.id));
    if (/Function/u.test(node.type)) {
      if (node.id) bound.push(node.id.name);
      for (const param of node.params) bound.push(...patternNames(param));
    }
    if (/^Class(Declaration|Expression)$/u.test(node.type) && node.id)
      bound.push(node.id.name);
    if (node.type === 'CatchClause') bound.push(...patternNames(node.param));
    if (
      node.type === 'ImportSpecifier' ||
      node.type === 'ImportDefaultSpecifier'
    )
      bound.push(node.local.name);
    if (node.type === 'ImportNamespaceSpecifier') bound.push(node.local.name);
    for (const each of bound) if (each === name) found.push(node);
  });
  return found;
}

const isName = (node, name) =>
  node?.type === 'Identifier' && node.name === name;

/** Plain `key: value` / shorthand properties only; else undefined. */
function plainProperties(object) {
  if (object?.type !== 'ObjectExpression') return undefined;
  const props = object.properties;
  if (
    props.some(
      (prop) =>
        prop.type !== 'Property' ||
        prop.computed ||
        prop.kind !== 'init' ||
        prop.key.type !== 'Identifier'
    )
  )
    return undefined;
  const keys = props.map((prop) => prop.key.name);
  if (new Set(keys).size !== keys.length) return undefined;
  return Object.fromEntries(props.map((prop) => [prop.key.name, prop.value]));
}

/** True for exactly vinextRollbackGuard({ provider, token: env.GH_TOKEN }). */
function isProductionGuard(node) {
  if (
    node?.type !== 'CallExpression' ||
    !isName(node.callee, GUARD) ||
    node.arguments.length !== 1
  )
    return false;
  const props = plainProperties(node.arguments[0]);
  return (
    props !== undefined &&
    Object.keys(props).sort().join() === 'provider,token' &&
    isName(props.provider, 'provider') &&
    props.token.type === 'MemberExpression' &&
    !props.token.computed &&
    !props.token.optional &&
    isName(props.token.object, 'env') &&
    isName(props.token.property, 'GH_TOKEN')
  );
}

/** Writes to env or to any env property inside root. */
function envWrites(root) {
  const touchesEnv = (target) =>
    isName(target, 'env') ||
    (target?.type === 'MemberExpression' && isName(target.object, 'env'));
  return nodes(
    root,
    (node) =>
      (node.type === 'AssignmentExpression' && touchesEnv(node.left)) ||
      (node.type === 'UpdateExpression' && touchesEnv(node.argument)) ||
      (node.type === 'UnaryExpression' &&
        node.operator === 'delete' &&
        touchesEnv(node.argument)) ||
      (node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' &&
        (isName(node.callee.object, 'Object') ||
          isName(node.callee.object, 'Reflect')) &&
        isName(node.arguments[0], 'env'))
  );
}

export function wiringFindings(source) {
  const program = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const findings = [];
  const main = program.body.find(
    (node) => node.type === 'FunctionDeclaration' && node.id?.name === 'main'
  );
  if (!main) return ['main() not found'];
  const inMain = (node) => node.start >= main.start && node.end <= main.end;

  // The guard: one import from its module, called exactly twice, nothing else.
  const guardImports = program.body.filter(
    (node) =>
      node.type === 'ImportDeclaration' &&
      node.source.value === GUARD_MODULE &&
      node.specifiers.some(
        (spec) =>
          spec.type === 'ImportSpecifier' &&
          spec.imported.name === GUARD &&
          spec.local.name === GUARD
      )
  );
  if (guardImports.length !== 1) findings.push(`${GUARD} is not imported`);
  if (bindings(program, GUARD).length !== 1)
    findings.push(`${GUARD} is shadowed`);
  const guardUses = mentions(program, GUARD);
  if (
    guardUses.some(({ role }) => role !== 'import' && role !== 'call') ||
    guardUses.filter(({ role }) => role === 'call').length !== 2
  )
    findings.push(`${GUARD} is used other than as the two production guards`);

  // The writers: one call each, in main(), and no other mention.
  const writerCall = (name, declared) => {
    const uses = mentions(program, name);
    const calls = uses.filter(({ role }) => role === 'call');
    const others = uses.filter(
      ({ role }) => role !== 'call' && role !== declared
    );
    if (others.length || calls.length !== 1 || !inMain(calls[0].parent)) {
      findings.push(`${name} has another reference or call site`);
      return undefined;
    }
    return calls[0].parent;
  };
  const restore = writerCall('restoreWebVersion', 'import');
  if (
    restore &&
    !(
      restore.arguments.length === 5 &&
      isName(restore.arguments[1], 'provider') &&
      isProductionGuard(restore.arguments[4])
    )
  )
    findings.push(
      'the operator rollback does not receive the production guard'
    );
  const publish = writerCall('publishFamilies', 'declaration');
  const options = plainProperties(publish?.arguments[1]);
  if (
    publish &&
    !(
      publish.arguments.length === 2 &&
      options !== undefined &&
      isName(options.provider, 'provider') &&
      isProductionGuard(options.rollbackGuard)
    )
  )
    findings.push('the publish restore does not receive the production guard');

  // provider: only the two cloudflareProvider(...) consts main() declares,
  // never reassigned, so the guard reads what the writer writes through.
  const providers = bindings(main, 'provider');
  if (
    providers.length !== 2 ||
    providers.some(
      (node) =>
        node.type !== 'VariableDeclarator' ||
        !isName(node.id, 'provider') ||
        node.init?.type !== 'CallExpression' ||
        !isName(node.init.callee, 'cloudflareProvider')
    ) ||
    nodes(
      main,
      (node) =>
        (node.type === 'AssignmentExpression' &&
          isName(node.left, 'provider')) ||
        (node.type === 'UpdateExpression' && isName(node.argument, 'provider'))
    ).length
  )
    findings.push('provider is re-bound in main()');

  // env: main()'s own parameter, never rebound or written.
  if (bindings(main, 'env').length !== 1 || envWrites(main).length)
    findings.push('env is re-bound or written in main()');
  return findings;
}

test('main() hands the production guard to both rollback writers', () => {
  assert.deepEqual(wiringFindings(SOURCE), []);
});

// Mutants of the publisher: each must be caught.
const PUBLISH_SITE =
  '    rollbackGuard: vinextRollbackGuard({ provider, token: env.GH_TOKEN }),\n';
const ROLLBACK_SITE =
  '      vinextRollbackGuard({ provider, token: env.GH_TOKEN })\n    );';
const PUBLISH_CALL = '  return publishFamilies(plan, {\n';
const RESTORE_CALL = '    return restoreWebVersion(\n';
const MAIN = 'async function main(mode, env) {\n';
const ALLOW = 'async () => {}';
for (const [name, from, to, finding] of [
  [
    'an allow-all publish guard',
    PUBLISH_SITE,
    `    rollbackGuard: ${ALLOW},\n`,
    /publish restore/,
  ],
  ['a deleted publish guard', PUBLISH_SITE, '', /publish restore/],
  [
    'an allow-all operator rollback guard',
    ROLLBACK_SITE,
    `      ${ALLOW}\n    );`,
    /operator rollback/,
  ],
  [
    'a deleted operator rollback guard',
    ROLLBACK_SITE,
    '    );',
    /operator rollback/,
  ],
  [
    'a guard without the compare token',
    PUBLISH_SITE,
    '    rollbackGuard: vinextRollbackGuard({ provider }),\n',
    /publish restore/,
  ],
  [
    'a guard with a spread argument',
    PUBLISH_SITE,
    '    rollbackGuard: vinextRollbackGuard({ provider, token: env.GH_TOKEN, ...{} }),\n',
    /publish restore/,
  ],
  [
    'a local stand-in named like the guard',
    MAIN,
    `${MAIN}  const vinextRollbackGuard = () => ${ALLOW};\n`,
    /shadowed/,
  ],
  [
    'a guard shadowed by a main() parameter',
    MAIN,
    `async function main(mode, env, vinextRollbackGuard = () => ${ALLOW}) {\n`,
    /shadowed/,
  ],
  [
    'a guard shadowed by destructuring',
    MAIN,
    `${MAIN}  const { vinextRollbackGuard } = { vinextRollbackGuard: () => ${ALLOW} };\n`,
    /shadowed/,
  ],
  [
    'a guard shadowed by a class',
    MAIN,
    `${MAIN}  class vinextRollbackGuard {}\n`,
    /shadowed/,
  ],
  [
    'a guard shadowed by a catch parameter',
    MAIN,
    `${MAIN}  try { throw () => ${ALLOW}; } catch (vinextRollbackGuard) { void vinextRollbackGuard; }\n`,
    /shadowed/,
  ],
  [
    'an aliased publish writer with an allow-all guard',
    MAIN,
    `${MAIN}  const pf = publishFamilies;\n  if (env.X) return pf(null, { rollbackGuard: ${ALLOW} });\n`,
    /publishFamilies has another/,
  ],
  [
    'an aliased operator writer with an allow-all guard',
    MAIN,
    `${MAIN}  const rw = restoreWebVersion;\n  if (env.X) return rw(null, null, null, null, ${ALLOW});\n`,
    /restoreWebVersion has another/,
  ],
  [
    'an operator writer in a helper outside main()',
    MAIN,
    `function helper(p, r) {\n  return restoreWebVersion(p, null, r, null, ${ALLOW});\n}\n\n${MAIN}`,
    /restoreWebVersion has another/,
  ],
  [
    'an options spread overriding the guard',
    PUBLISH_SITE,
    `${PUBLISH_SITE}    ...{ rollbackGuard: ${ALLOW} },\n`,
    /publish restore/,
  ],
  [
    'a duplicate rollbackGuard key',
    PUBLISH_SITE,
    `${PUBLISH_SITE}    rollbackGuard: ${ALLOW},\n`,
    /publish restore/,
  ],
  [
    'a stub provider in a nested block before the publish',
    PUBLISH_CALL,
    `  {\n    const provider = {};\n    void provider;\n  }\n${PUBLISH_CALL}`,
    /provider is re-bound/,
  ],
  [
    'an env without the compare token',
    RESTORE_CALL,
    `    env = { ...env, GH_TOKEN: undefined };\n${RESTORE_CALL}`,
    /env is re-bound or written/,
  ],
  [
    'a deleted compare token',
    RESTORE_CALL,
    `    delete env.GH_TOKEN;\n${RESTORE_CALL}`,
    /env is re-bound or written/,
  ],
  [
    'a computed write to the compare token',
    RESTORE_CALL,
    `    env['GH_TOKEN'] = '';\n${RESTORE_CALL}`,
    /env is re-bound or written/,
  ],
  [
    'an Object.assign over env',
    RESTORE_CALL,
    `    Object.assign(env, { GH_TOKEN: '' });\n${RESTORE_CALL}`,
    /env is re-bound or written/,
  ],
])
  test(`the wiring check catches ${name}`, () => {
    assert.equal(SOURCE.split(from).length, 2, 'mutation site must be unique');
    const findings = wiringFindings(SOURCE.replace(from, to));
    assert.ok(
      findings.some((text) => finding.test(text)),
      `${name}: ${JSON.stringify(findings)}`
    );
  });

test('the wiring check catches a writer handed another provider', () => {
  const mutated = SOURCE.replace(
    '    return restoreWebVersion(\n      plan,\n      provider,\n',
    '    const other = cloudflareProvider({ token });\n    return restoreWebVersion(\n      plan,\n      other,\n'
  );
  assert.notEqual(mutated, SOURCE, 'mutation site must exist');
  assert.ok(
    wiringFindings(mutated).some((text) => /operator rollback/.test(text))
  );
});
