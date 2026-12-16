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
  if (node?.type !== 'ObjectExpression') return undefined;
  const entry = node.properties.find(
    (item) => !item.computed && item.key?.name === name
  );
  if (!entry) return undefined;
  return entry.type === 'ObjectMethod' ? entry : entry.value;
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

function unwrapPromiseThen(expr) {
  if (
    expr?.type === 'CallExpression' &&
    expr.callee.property?.name === 'then'
  ) {
    return expr.arguments[0];
  }
  return null;
}

function unwrapFactoryReturn(fnNode) {
  if (!fnNode) return null;
  if (
    fnNode.type === 'ArrowFunctionExpression' &&
    fnNode.body.type !== 'BlockStatement'
  ) {
    return fnNode.body;
  }
  const statements = fnNode.body?.body;
  if (!Array.isArray(statements) || statements.length !== 1) return null;
  if (statements[0].type === 'ReturnStatement') return statements[0].argument;
  return null;
}

function isBridgeHandlerInitializer(body, bridgeImports, initializer) {
  const callback = unwrapPromiseThen(initializer);
  const candidate = callback?.body ?? initializer;
  if (
    bridgeImports.some(
      (name) =>
        callTo(candidate, name) &&
        Boolean(property(candidate.arguments[0], 'start')) &&
        Boolean(property(candidate.arguments[0], 'endpoints'))
    )
  ) {
    return true;
  }
  // Support handler factory functions: `const handler = () => loadModule(...).then(...)`
  const returned = unwrapFactoryReturn(initializer);
  if (returned) {
    return isBridgeHandlerInitializer(body, bridgeImports, returned);
  }
  return false;
}

function resolvesToBridgeHandler(
  body,
  bridgeImports,
  callee,
  localAliases = new Map()
) {
  const unwrapped =
    callee?.type === 'AwaitExpression' ? callee.argument : callee;
  if (!unwrapped) return false;
  if (unwrapped.type === 'Identifier') {
    const aliasInit = localAliases.get(unwrapped.name);
    if (
      aliasInit &&
      resolvesToBridgeHandler(body, bridgeImports, aliasInit, localAliases)
    ) {
      return true;
    }
    const init = findBinding(body, unwrapped.name);
    return Boolean(
      init && isBridgeHandlerInitializer(body, bridgeImports, init)
    );
  }
  if (
    unwrapped.type === 'CallExpression' &&
    unwrapped.callee.type === 'Identifier'
  ) {
    const init = findBinding(body, unwrapped.callee.name);
    return Boolean(
      init && isBridgeHandlerInitializer(body, bridgeImports, init)
    );
  }
  return false;
}

function isFailClosedErrorResponse(node) {
  if (node?.type === 'NewExpression' && node.callee.name === 'Response') {
    const status = property(node.arguments[1], 'status')?.value;
    return Number.isInteger(status) && status >= 400 && status < 600;
  }
  if (callTo(node, 'bridgeErrorResponse')) return true;
  return false;
}

function isFailClosedResponseExpr(node, failClosedVars) {
  if (!node) return false;
  if (isFailClosedErrorResponse(node)) return true;
  if (node.type === 'Identifier' && failClosedVars.has(node.name)) return true;
  if (
    callTo(node, 'enforceStagingCookiePolicy') &&
    node.arguments.length >= 2
  ) {
    const inner = node.arguments[1];
    if (inner?.type === 'LogicalExpression' && inner.operator === '??') {
      return isFailClosedResponseExpr(inner.right, failClosedVars);
    }
    return isFailClosedResponseExpr(inner, failClosedVars);
  }
  return false;
}

function isFailClosedBranch(stmt, failClosedVars) {
  const statements =
    stmt?.type === 'BlockStatement' ? stmt.body : stmt ? [stmt] : [];
  if (statements.length === 0) return false;
  const scopedVars = new Set(failClosedVars);
  return statements.every((item) => {
    if (item.type === 'ThrowStatement') return true;
    if (item.type === 'VariableDeclaration') {
      return item.declarations.every((decl) => {
        if (!isFailClosedResponseExpr(decl.init, scopedVars)) return false;
        if (decl.id?.type === 'Identifier') scopedVars.add(decl.id.name);
        return true;
      });
    }
    if (item.type === 'ReturnStatement') {
      return isFailClosedResponseExpr(item.argument, scopedVars);
    }
    if (
      item.type === 'ExpressionStatement' &&
      item.expression.type === 'AssignmentExpression' &&
      isFailClosedResponseExpr(item.expression.right, scopedVars)
    ) {
      return true;
    }
    return false;
  });
}

function isBridgeCallExpression(
  body,
  bridgeImports,
  rawExpr,
  requestParamName,
  localAliases
) {
  const expression =
    rawExpr?.type === 'AwaitExpression' ? rawExpr.argument : rawExpr;
  if (
    expression?.type !== 'CallExpression' ||
    expression.arguments[0]?.name !== requestParamName
  ) {
    return false;
  }
  return resolvesToBridgeHandler(
    body,
    bridgeImports,
    expression.callee,
    localAliases
  );
}

function isEdgePageCacheWrapperCall(
  body,
  bridgeImports,
  rawExpr,
  requestParamName,
  localFunctions,
  depth
) {
  const expression =
    rawExpr?.type === 'AwaitExpression' ? rawExpr.argument : rawExpr;
  if (!callTo(expression, 'serveWithEdgePageCache')) return false;
  const cacheImports = namedImports(
    body,
    '../src/lib/edge-page-cache',
    'serveWithEdgePageCache'
  );
  if (!cacheImports.includes('serveWithEdgePageCache')) return false;
  const optionsObj = expression.arguments[0];
  const reqProp = property(optionsObj, 'request');
  const renderProp = property(optionsObj, 'render');
  if (reqProp?.name !== requestParamName || !renderProp) return false;
  if (renderProp.type === 'Identifier') {
    const localFn = localFunctions.get(renderProp.name);
    if (localFn) {
      return delegatesToSharedBridge(
        body,
        bridgeImports,
        localFn,
        requestParamName,
        depth + 1
      );
    }
  }
  return false;
}

function delegatesToSharedBridge(
  body,
  bridgeImports,
  fnOrExpr,
  requestParamName,
  depth = 0
) {
  if (depth > 4 || !fnOrExpr) return false;
  if (
    fnOrExpr.type === 'CallExpression' &&
    fnOrExpr.callee.type === 'Identifier'
  ) {
    const targetFn = findBinding(body, fnOrExpr.callee.name);
    if (!targetFn?.body) return false;
    const reqArgIndex = fnOrExpr.arguments.findIndex(
      (arg) => arg?.name === requestParamName
    );
    if (reqArgIndex < 0) return false;
    const targetParam = targetFn.params?.[reqArgIndex]?.name;
    if (!targetParam) return false;
    return blockCallsSharedApiBridge(
      body,
      bridgeImports,
      targetFn.body,
      targetParam,
      depth + 1
    );
  }
  if (fnOrExpr.type === 'ArrowFunctionExpression') {
    if (fnOrExpr.body.type === 'BlockStatement') {
      return blockCallsSharedApiBridge(
        body,
        bridgeImports,
        fnOrExpr.body,
        requestParamName,
        depth + 1
      );
    }
    return delegatesToSharedBridge(
      body,
      bridgeImports,
      fnOrExpr.body,
      requestParamName,
      depth + 1
    );
  }
  return false;
}

function blockCallsSharedApiBridge(
  body,
  bridgeImports,
  block,
  requestParamName,
  depth = 0,
  localAliases = new Map(),
  localFunctions = new Map(),
  failClosedVars = new Set()
) {
  if (depth > 4 || !Array.isArray(block?.body)) return false;

  for (const stmt of block.body) {
    if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations) {
        if (!decl.init) continue;
        if (
          isBridgeCallExpression(
            body,
            bridgeImports,
            decl.init,
            requestParamName,
            localAliases
          )
        ) {
          return true;
        }
        if (decl.id?.type === 'Identifier') {
          if (decl.init.type === 'ArrowFunctionExpression') {
            localFunctions.set(decl.id.name, decl.init);
          } else if (callTo(decl.init, 'startupRefusal')) {
            failClosedVars.add(decl.id.name);
          }
        }
      }
      continue;
    }

    if (stmt.type === 'TryStatement') {
      if (
        blockCallsSharedApiBridge(
          body,
          bridgeImports,
          stmt.block,
          requestParamName,
          depth + 1,
          localAliases,
          localFunctions,
          failClosedVars
        )
      ) {
        return true;
      }
      // A try block that only parses config/env (no unclassified returns) can precede the bridge.
      if (hasUnclassifiedReturn(stmt.block, Infinity)) return false;
      continue;
    }

    if (stmt.type === 'ReturnStatement') {
      if (
        isBridgeCallExpression(
          body,
          bridgeImports,
          stmt.argument,
          requestParamName,
          localAliases
        )
      ) {
        return true;
      }
      if (
        isEdgePageCacheWrapperCall(
          body,
          bridgeImports,
          stmt.argument,
          requestParamName,
          localFunctions,
          depth
        )
      ) {
        return true;
      }
      if (
        stmt.argument?.type === 'CallExpression' &&
        stmt.argument.callee.type === 'Identifier' &&
        localFunctions.has(stmt.argument.callee.name)
      ) {
        if (
          delegatesToSharedBridge(
            body,
            bridgeImports,
            localFunctions.get(stmt.argument.callee.name),
            requestParamName,
            depth + 1
          )
        ) {
          return true;
        }
      }
      return false;
    }

    if (stmt.type === 'ExpressionStatement') {
      const expr = stmt.expression;
      if (expr.type === 'AssignmentExpression') {
        if (
          isBridgeCallExpression(
            body,
            bridgeImports,
            expr.right,
            requestParamName,
            localAliases
          )
        ) {
          return true;
        }
        // Track lazy handler initialization such as `handler ??= createHandler()`.
        if (
          expr.left.type === 'Identifier' &&
          (expr.operator === '??=' || expr.operator === '=')
        ) {
          localAliases.set(expr.left.name, expr.right);
        }
        continue;
      }
      // Non-returning setup call before the bridge (e.g. `configureAiAbuseGuard(env)`).
      if (expr.type === 'CallExpression') {
        continue;
      }
      return false;
    }

    if (stmt.type === 'IfStatement') {
      // Allow an `if (...) return renderPage();` only when every non-bridge branch delegates to the bridge or fails closed.
      const consequentReturnsLocalBridge =
        stmt.consequent?.type === 'ReturnStatement' &&
        stmt.consequent.argument?.type === 'CallExpression' &&
        stmt.consequent.argument.callee.type === 'Identifier' &&
        localFunctions.has(stmt.consequent.argument.callee.name) &&
        delegatesToSharedBridge(
          body,
          bridgeImports,
          localFunctions.get(stmt.consequent.argument.callee.name),
          requestParamName,
          depth + 1
        );
      if (consequentReturnsLocalBridge && !stmt.alternate) {
        continue;
      }
      if (isFailClosedBranch(stmt.consequent, failClosedVars)) {
        if (!stmt.alternate) continue;
        if (stmt.alternate.type === 'BlockStatement') {
          if (
            blockCallsSharedApiBridge(
              body,
              bridgeImports,
              stmt.alternate,
              requestParamName,
              depth + 1,
              localAliases,
              localFunctions,
              failClosedVars
            )
          ) {
            return true;
          }
        } else if (stmt.alternate.type === 'IfStatement') {
          if (
            blockCallsSharedApiBridge(
              body,
              bridgeImports,
              { body: [stmt.alternate] },
              requestParamName,
              depth + 1,
              localAliases,
              localFunctions,
              failClosedVars
            )
          ) {
            return true;
          }
        }
      }
      return false;
    }

    return false;
  }

  return false;
}

function registerSharedApiBridge(body, fetchEntry) {
  const bridgeImports = namedImports(
    body,
    '@tuturuuu/start-bridge/start/handler',
    'createBridgeHandler'
  );
  if (!bridgeImports.length) return false;

  const requestParamName = fetchEntry.params?.[0]?.name;
  if (!requestParamName) return false;
  return blockCallsSharedApiBridge(
    body,
    bridgeImports,
    fetchEntry.body,
    requestParamName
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
