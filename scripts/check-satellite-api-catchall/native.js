const { parse } = require('@babel/parser');

function someNode(node, test) {
  if (!node?.type) return false;
  return (
    test(node) ||
    Object.values(node).some((value) =>
      Array.isArray(value)
        ? value.some((child) => someNode(child, test))
        : someNode(value, test)
    )
  );
}

function callTo(node, name) {
  return node?.type === 'CallExpression' && node.callee.name === name;
}

function findBinding(body, name) {
  for (const original of body) {
    const statement =
      original.type === 'ExportNamedDeclaration'
        ? original.declaration
        : original;
    if (!statement) continue;
    if (statement.type === 'FunctionDeclaration' && statement.id?.name === name)
      return statement;
    if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const')
      continue;
    const declaration = statement.declarations.find(
      ({ id }) => id.name === name
    );
    if (declaration) return declaration.init;
  }
}

function property(node, name) {
  return node?.type === 'ObjectExpression'
    ? node.properties.find(
        (entry) => !entry.computed && entry.key?.name === name
      )?.value
    : undefined;
}

function namedImports(body, moduleName, exportName) {
  return body.flatMap((node) =>
    node.type === 'ImportDeclaration' && node.source.value === moduleName
      ? node.specifiers
          .filter((spec) => spec.imported?.name === exportName)
          .map((spec) => spec.local.name)
      : []
  );
}

function registerSharedApiBridge(body, fetchEntry) {
  const bridgeImports = namedImports(
    body,
    '@tuturuuu/start-bridge/start/handler',
    'createBridgeHandler'
  );
  if (!bridgeImports.length) return false;

  // Identify the first executable statement that can answer the original request.
  // A branch before the bridge is unclassified even if another path calls it.
  let first = fetchEntry.body.body?.find(
    (statement) => statement.type !== 'VariableDeclaration'
  );
  if (first?.type === 'TryStatement') {
    first = first.block.body.find(
      (statement) => statement.type !== 'VariableDeclaration'
    );
  }
  const call =
    first?.type === 'ReturnStatement'
      ? first.argument
      : first?.type === 'ExpressionStatement' &&
          first.expression.type === 'AssignmentExpression'
        ? first.expression.right
        : null;
  const expression = call?.type === 'AwaitExpression' ? call.argument : call;
  if (
    expression?.type !== 'CallExpression' ||
    expression.arguments[0]?.name !== fetchEntry.params[0]?.name
  )
    return false;
  const binding =
    expression.callee.type === 'AwaitExpression'
      ? expression.callee.argument
      : expression.callee;
  if (binding.type !== 'Identifier') return false;
  const initializer = findBinding(body, binding.name);
  const callback =
    initializer?.type === 'CallExpression' &&
    initializer.callee.property?.name === 'then'
      ? initializer.arguments[0]
      : null;
  return bridgeImports.some(
    (name) =>
      callTo(callback?.body, name) &&
      Boolean(property(callback.body.arguments[0], 'start')) &&
      Boolean(property(callback.body.arguments[0], 'endpoints'))
  );
}

function isApiPathBranch(node) {
  if (node?.type !== 'IfStatement') return false;
  const check =
    node.test.type === 'LogicalExpression' && node.test.operator === '||'
      ? node.test.right
      : node.test;
  return (
    check.type === 'CallExpression' &&
    check.callee.object?.property?.name === 'pathname' &&
    check.callee.property?.name === 'startsWith' &&
    check.arguments[0]?.value === '/api/'
  );
}

function hasUnclassifiedReturn(block, before, delegates = []) {
  const knownResponses = new Set(['admitMountedMutation', 'workerBuildInfo']);
  const knownResult = (name) =>
    someNode(
      block,
      (node) =>
        node.type === 'VariableDeclarator' &&
        node.id.name === name &&
        knownResponses.has(node.init?.callee?.name)
    );
  return someNode(block, (node) => {
    if (node.type !== 'ReturnStatement' || node.start >= before) return false;
    const value = node.argument;
    if (value?.type === 'NewExpression' && value.callee.name === 'Response') {
      const status = property(value.arguments[1], 'status')?.value;
      return !Number.isInteger(status) || status < 400 || status >= 600;
    }
    if (value?.type === 'Identifier') return !knownResult(value.name);
    if (callTo(value, 'collectDocumentSecurityReport')) return false;
    return !delegates.some((name) => callTo(value, name));
  });
}

function handlesApiBeforeRendering(body, fetchEntry) {
  const apiImports = namedImports(
    body,
    '../src/native/api.server',
    'apiRequest'
  );
  if (!apiImports.length) return false;
  return someNode(
    fetchEntry.body,
    (node) =>
      isApiPathBranch(node) &&
      !hasUnclassifiedReturn(fetchEntry.body, node.start) &&
      apiImports.some((name) =>
        someNode(node.consequent, (statement) => {
          const result = statement.right ?? statement.argument;
          return (
            result?.type === 'AwaitExpression' && callTo(result.argument, name)
          );
        })
      ) &&
      someNode(
        node.alternate,
        (statement) =>
          statement.type === 'CallExpression' &&
          statement.callee.property?.name === 'fetch' &&
          statement.callee.object?.name === 'handler'
      )
  );
}

function nativeWorkerHandlesApi(source) {
  const { body } = parse(source, {
    sourceType: 'module',
    plugins: ['typescript'],
  }).program;
  const entry = body.find(
    (node) => node.type === 'ExportDefaultDeclaration'
  )?.declaration;
  let fetchEntry = property(entry, 'fetch');
  const policies = namedImports(
    body,
    '@tuturuuu/start-bridge/response-policy',
    'withHstsResponsePolicy'
  );
  if (policies.some((name) => callTo(fetchEntry, name)))
    fetchEntry = fetchEntry.arguments[0];
  if (fetchEntry?.type === 'Identifier')
    fetchEntry = findBinding(body, fetchEntry.name);
  if (!fetchEntry?.body) return false;
  if (
    registerSharedApiBridge(body, fetchEntry) ||
    handlesApiBeforeRendering(body, fetchEntry)
  )
    return true;
  // A custom fetch entry can delegate after its mounted-request admission.
  return someNode(fetchEntry.body, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier')
      return false;
    const delegate = findBinding(body, node.callee.name);
    return (
      delegate?.type === 'FunctionDeclaration' &&
      !hasUnclassifiedReturn(fetchEntry.body, node.start, [node.callee.name]) &&
      handlesApiBeforeRendering(body, delegate)
    );
  });
}

module.exports = { nativeWorkerHandlesApi };
