// Parsing helpers for the Web-delegated scan: the module a node loads, and
// the literal shape of the guard's `assuranceAuthority: 'web'` option.
import { parse } from '@babel/parser';

export const GUARD = 'guardApiProxyRequest';
export const AUTHORITY = 'assuranceAuthority';

export function program(file, source) {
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
export function* nodes(node, parent = null) {
  if (!node || typeof node.type !== 'string') return;
  yield [node, parent];
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    for (const child of Array.isArray(value) ? value : [value])
      if (child && typeof child === 'object') yield* nodes(child, node);
  }
}

export const named = (node, name) =>
  (node?.type === 'Identifier' && node.name === name) ||
  (node?.type === 'StringLiteral' && node.value === name);
export const literal = (node) =>
  node?.type === 'StringLiteral'
    ? node.value
    : node?.type === 'TemplateLiteral' && node.expressions.length === 0
      ? node.quasis[0]?.value.cooked
      : undefined;
/** `assuranceAuthority: 'web'` written as a plain, non-computed property. */
export const webProperty = (node) =>
  node?.type === 'ObjectProperty' &&
  !node.computed &&
  !node.shorthand &&
  named(node.key, AUTHORITY) &&
  node.value.type === 'StringLiteral' &&
  node.value.value === 'web';
/** An object literal of plain keys, no spread, whose only authority is 'web'. */
export const webOptions = (node) =>
  node?.type === 'ObjectExpression' &&
  node.properties.every(
    (property) => property.type === 'ObjectProperty' && !property.computed
  ) &&
  node.properties.filter(webProperty).length === 1;

/**
 * A run-time specifier: a string; `{ template }` for a template whose fixed
 * head is a relative directory (ending in `/`) and whose later parts never
 * climb, checked against the app's own tree by the caller; or '?' for
 * anything else built at run time.
 */
export function specifier(node) {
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
export function moduleOf(node) {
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

/** A call `expect(<name>).<matcher>(...)`, or undefined. */
export function expectation(node, matcher) {
  return node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    named(node.callee.property, matcher) &&
    node.callee.object.type === 'CallExpression' &&
    named(node.callee.object.callee, 'expect')
    ? node.callee.object.arguments[0]
    : undefined;
}
