/**
 * Finds `cipher.update(data)` calls whose data is not provably binary and that
 * pass no input encoding. Resolution is lexical and per file: a value that
 * cannot be shown to be binary counts as a possible string.
 */

const { parse } = require('@babel/parser');

const FACTORIES = new Set([
  'createCipher',
  'createCipheriv',
  'createDecipher',
  'createDecipheriv',
]);
const CHAINABLE = new Set(['setAAD', 'setAuthTag', 'setAutoPadding']);
const CIPHER_TYPE =
  /^(?:De)?[Cc]ipher(?:iv|GCM|CCM|OCB|ChaCha20Poly1305)?(?:Types)?$/;
const BINARY_TYPE =
  /^(?:Buffer|DataView|ArrayBufferView|(?:Big)?(?:Ui|I)nt\d+(?:Clamped)?Array|Float\d+Array)$/;
const BUFFER_MAKERS = new Set([
  'alloc',
  'allocUnsafe',
  'allocUnsafeSlow',
  'concat',
  'from',
]);
const WRAPPERS = new Set([
  'AwaitExpression',
  'ParenthesizedExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
]);

const unwrap = (node) => {
  let current = node;
  while (current && WRAPPERS.has(current.type)) {
    current = current.expression ?? current.argument;
  }
  return current;
};
const isCall = (node) =>
  node?.type === 'CallExpression' || node?.type === 'OptionalCallExpression';
const isMember = (node) =>
  node?.type === 'MemberExpression' ||
  node?.type === 'OptionalMemberExpression';
const isFunction = (node) => /Function|Method/.test(node?.type ?? '');

function keyName(node, key) {
  if (key?.type === 'StringLiteral') return key.value;
  if (!node.computed && key?.type === 'Identifier') return key.name;
  return undefined;
}

function children(node) {
  return Object.values(node)
    .flat()
    .filter((value) => value && typeof value.type === 'string');
}

function lookup(scope, name) {
  for (let current = scope; current; current = current.parent) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
  }
  return undefined;
}

function bind(scope, name, info = {}) {
  const binding = scope.bindings.get(name) ?? { sources: [] };
  if (info.type) binding.type = info.type;
  if (info.factory) binding.factory = true;
  binding.sources.push(...(info.sources ?? []));
  scope.bindings.set(name, binding);
}

/** Declares every name in a pattern; `from` says where its value comes from. */
function declare(scope, pattern, from) {
  if (!pattern) return;
  const type = pattern.typeAnnotation?.typeAnnotation;
  if (pattern.type === 'Identifier') {
    bind(scope, pattern.name, { type, sources: from ? [from] : [] });
  } else if (pattern.type === 'AssignmentPattern') {
    declare(scope, pattern.left, { node: pattern.right, scope });
  } else if (pattern.type === 'TSParameterProperty') {
    declare(scope, pattern.parameter);
  } else if (pattern.type === 'RestElement') {
    declare(scope, pattern.argument);
  } else if (pattern.type === 'ArrayPattern') {
    pattern.elements.forEach((element, index) => {
      declare(scope, element, from && { ...from, index });
    });
  } else if (pattern.type === 'ObjectPattern') {
    for (const property of pattern.properties) {
      if (property.type === 'RestElement') {
        declare(scope, property);
        continue;
      }
      const key = keyName(property, property.key);
      declare(scope, property.value, from && { ...from, key });
      if (FACTORIES.has(key) && property.value.type === 'Identifier') {
        bind(scope, property.value.name, { factory: true });
      }
    }
  }
}

/** Builds lexical scopes and collects assignments and `.update()` calls. */
function collect(ast) {
  const assignments = [];
  const updates = [];
  const scopes = new WeakMap();

  function visit(node, outer, functionScope) {
    let scope = outer;
    let owner = functionScope;
    if (node.type === 'FunctionDeclaration' && node.id) {
      bind(outer, node.id.name, { sources: [{ node, scope: outer }] });
    }
    if (
      isFunction(node) ||
      /^(?:BlockStatement|For\w*Statement|CatchClause|SwitchStatement)$/.test(
        node.type
      )
    ) {
      scope = { parent: outer, bindings: new Map() };
      scopes.set(node, scope);
    }
    if (isFunction(node)) {
      owner = scope;
      for (const param of node.params ?? []) declare(scope, param);
    }
    if (node.type === 'CatchClause') declare(scope, node.param);
    if (node.type === 'VariableDeclaration') {
      const target = node.kind === 'var' ? owner : scope;
      for (const { id, init } of node.declarations) {
        declare(target, id, init && { node: init, scope: target });
      }
    }
    if (node.type === 'ImportSpecifier') {
      const imported = node.imported.name ?? node.imported.value;
      if (FACTORIES.has(imported)) {
        bind(scope, node.local.name, { factory: true });
      }
    }
    if (
      node.type === 'AssignmentExpression' &&
      node.left.type === 'Identifier'
    ) {
      assignments.push({ name: node.left.name, node: node.right, scope });
    }
    if (isCall(node) && isMember(node.callee)) {
      if (keyName(node.callee, node.callee.property) === 'update') {
        updates.push({ node, scope });
      }
    }
    for (const child of children(node)) visit(child, scope, owner);
  }

  const root = { parent: null, bindings: new Map() };
  visit(ast.program, root, root);
  for (const { name, node, scope } of assignments) {
    lookup(scope, name)?.sources.push({ node, scope });
  }
  return { updates, scopes };
}

function createChecker(scopes) {
  function isCipher(input, scope, seen = new Set()) {
    const node = unwrap(input);
    if (!node) return false;
    if (isCall(node)) {
      const { callee } = node;
      if (callee.type === 'Identifier') {
        return (
          FACTORIES.has(callee.name) || !!lookup(scope, callee.name)?.factory
        );
      }
      if (!isMember(callee)) return false;
      const name = keyName(callee, callee.property);
      return (
        FACTORIES.has(name) ||
        (CHAINABLE.has(name) && isCipher(callee.object, scope, seen))
      );
    }
    if (node.type === 'ConditionalExpression') {
      return (
        isCipher(node.consequent, scope, seen) ||
        isCipher(node.alternate, scope, seen)
      );
    }
    if (node.type !== 'Identifier') return false;
    const binding = lookup(scope, node.name);
    if (!binding || seen.has(binding)) return false;
    seen.add(binding);
    return (
      CIPHER_TYPE.test(binding.type?.typeName?.name ?? '') ||
      binding.sources.some((source) =>
        isCipher(source.node, source.scope, seen)
      )
    );
  }

  function isBinaryType(type) {
    if (type?.type === 'TSUnionType') {
      const members = type.types.filter(
        (member) => !/^TS(?:Null|Undefined)Keyword$/.test(member.type)
      );
      return members.length > 0 && members.every(isBinaryType);
    }
    if (type?.type !== 'TSTypeReference') return false;
    return BINARY_TYPE.test(
      type.typeName.right?.name ?? type.typeName.name ?? ''
    );
  }

  /** The values a function returns, each with the scope it is read in. */
  function returnsOf(fn, outer) {
    const scope = scopes.get(fn) ?? outer;
    if (fn.body.type !== 'BlockStatement') return [{ node: fn.body, scope }];
    const found = [];
    const visit = (node, current) => {
      const next = scopes.get(node) ?? current;
      if (node.type === 'ReturnStatement') {
        found.push({ node: node.argument, scope: next });
      }
      for (const child of children(node)) {
        if (!isFunction(child)) visit(child, next);
      }
    };
    visit(fn.body, scope);
    return found;
  }

  function functionFor(callee, scope) {
    if (isFunction(callee)) return { fn: callee, scope };
    if (callee?.type !== 'Identifier') return undefined;
    const source = lookup(scope, callee.name)?.sources[0];
    return isFunction(source?.node)
      ? { fn: source.node, scope: source.scope }
      : undefined;
  }

  const allReturns = (target, test) => {
    const returns = returnsOf(target.fn, target.scope);
    return returns.length > 0 && returns.every(test);
  };

  /** Whether a (possibly destructured) value source is binary. */
  function isBinarySource({ node, scope, index, key }, seen) {
    const value = unwrap(node);
    if (index === undefined && key === undefined) {
      return isBinary(value, scope, seen);
    }
    if (index !== undefined) {
      if (value?.type === 'ArrayExpression') {
        return isBinary(value.elements[index], scope, seen);
      }
      // `const [a, b] = parts.map((part) => Buffer.from(part, ...))`
      if (!isCall(value) || !isMember(value.callee)) return false;
      if (keyName(value.callee, value.callee.property) !== 'map') return false;
      const mapper = functionFor(value.arguments[0], scope);
      return (
        !!mapper &&
        allReturns(mapper, (item) => isBinary(item.node, item.scope, seen))
      );
    }
    const hasBinaryKey = (object, objectScope) => {
      const property = unwrap(object)?.properties?.find(
        (candidate) => keyName(candidate, candidate.key) === key
      );
      return !!property && isBinary(property.value, objectScope, seen);
    };
    if (value?.type === 'ObjectExpression') return hasBinaryKey(value, scope);
    const target = isCall(value) && functionFor(value.callee, scope);
    return (
      !!target &&
      allReturns(target, (item) => hasBinaryKey(item.node, item.scope))
    );
  }

  function isBinary(input, scope, seen = new Set()) {
    const node = unwrap(input);
    if (!node) return false;
    switch (node.type) {
      case 'NewExpression':
        return BINARY_TYPE.test(node.callee.name ?? '');
      case 'ConditionalExpression':
        return (
          isBinary(node.consequent, scope, seen) &&
          isBinary(node.alternate, scope, seen)
        );
      case 'LogicalExpression':
        return (
          isBinary(node.left, scope, seen) && isBinary(node.right, scope, seen)
        );
      case 'Identifier': {
        const binding = lookup(scope, node.name);
        if (!binding) return false;
        if (binding.type) return isBinaryType(binding.type);
        if (seen.has(binding)) return true;
        seen.add(binding);
        const result =
          binding.sources.length > 0 &&
          binding.sources.every((source) => isBinarySource(source, seen));
        seen.delete(binding);
        return result;
      }
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const { callee } = node;
        if (callee.name === 'randomBytes') return node.arguments.length === 1;
        if (!isMember(callee)) {
          const target = functionFor(callee, scope);
          return (
            !!target &&
            (isBinaryType(target.fn.returnType?.typeAnnotation) ||
              allReturns(target, (item) =>
                isBinary(item.node, item.scope, seen)
              ))
          );
        }
        const name = keyName(callee, callee.property);
        if (callee.object.name === 'Buffer') return BUFFER_MAKERS.has(name);
        if (name === 'subarray') return true;
        if (name === 'slice') return isBinary(callee.object, scope, seen);
        if (name === 'encode') {
          return callee.object.callee?.name === 'TextEncoder';
        }
        return (
          ['digest', 'final', 'getAuthTag'].includes(name) &&
          node.arguments.length === 0
        );
      }
      default:
        return false;
    }
  }

  return { isCipher, isBinary };
}

const hasEncoding = (node) =>
  !!node &&
  node.type !== 'NullLiteral' &&
  node.name !== 'undefined' &&
  node.operator !== 'void';

/** `{ line, argument }` for each unsafe cipher `.update()` call in `source`. */
function unsafeCipherUpdates(source, file) {
  const typescript = /\.[cm]?tsx?$/.test(file);
  const jsx = !/\.[cm]?ts$/.test(file);
  const ast = parse(source, {
    sourceType: 'unambiguous',
    plugins: [
      ...(typescript ? ['typescript'] : []),
      ...(jsx ? ['jsx'] : []),
      'decorators-legacy',
    ],
  });
  const { updates, scopes } = collect(ast);
  const { isCipher, isBinary } = createChecker(scopes);
  return updates
    .filter(({ node, scope }) => {
      const [data, encoding] = node.arguments;
      return (
        !!data &&
        isCipher(node.callee.object, scope) &&
        !hasEncoding(encoding) &&
        !isBinary(data, scope)
      );
    })
    .map(({ node }) => ({
      line: node.arguments[0].loc.start.line,
      argument: source.slice(node.arguments[0].start, node.arguments[0].end),
    }));
}

module.exports = { unsafeCipherUpdates };
