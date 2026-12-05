const { parse } = require('@babel/parser');
const { rewriteMatches, sameRewritePath } = require('./route-matches.js');

function readWorkspacePaths(readText) {
  const source = readText(WORKSPACE_API_PATHS);
  if (source == null) return [];
  const { body } = program(source);
  const declarations = body.flatMap(
    (node) => node.declaration?.declarations ?? []
  );
  const bindings = locals(body);
  const paths = resolve(
    declarations.find(
      ({ id }) => id.name === 'TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS'
    )?.init,
    bindings
  );
  if (paths?.type !== 'ArrayExpression')
    throw new Error('Cannot classify Web workspace API rewrite paths');
  return paths.elements.map((entry) => sourceString(entry, bindings));
}

const WORKSPACE_API_PATHS = 'packages/utils/src/web-workspace-api-paths.ts';
const API_FALLBACK_SHAPE = '/api/x/y';

function program(source) {
  return parse(source, { sourceType: 'unambiguous', plugins: ['typescript'] })
    .program;
}

function key(node) {
  return node?.name ?? node?.value;
}

function locals(body, outer = new Map()) {
  const bindings = new Map(outer);
  for (const declaration of body) {
    if (
      declaration.type !== 'VariableDeclaration' ||
      declaration.kind !== 'const'
    )
      continue;
    for (const { id, init } of declaration.declarations) {
      if (id.type === 'Identifier' && init) bindings.set(id.name, init);
    }
  }
  return bindings;
}

function resolve(node, bindings) {
  const seen = new Set();
  while (node) {
    if (seen.has(node)) throw new Error('cyclic config binding');
    seen.add(node);
    if (node.type === 'Identifier' && bindings.has(node.name)) {
      node = bindings.get(node.name);
    } else if (
      node.type === 'TSAsExpression' ||
      node.type === 'TSSatisfiesExpression'
    ) {
      node = node.expression;
    } else {
      return node;
    }
  }
  return node;
}

function returns(node) {
  if (node.type === 'ReturnStatement') return [node.argument];
  if (node.type === 'BlockStatement') return node.body.flatMap(returns);
  if (node.type === 'IfStatement') {
    return [
      ...returns(node.consequent),
      ...(node.alternate ? returns(node.alternate) : []),
    ];
  }
  const setup =
    node.type === 'ExpressionStatement' &&
    node.expression.type === 'AwaitExpression' &&
    call(node.expression.argument, 'initOpenNextCloudflareForDev');
  if (
    setup ||
    ['VariableDeclaration', 'EmptyStatement', 'ThrowStatement'].includes(
      node.type
    )
  ) {
    return [];
  }
  throw new Error('unknown return flow: ' + node.type);
}

function results(fn, bindings) {
  if (
    ![
      'ObjectMethod',
      'FunctionDeclaration',
      'FunctionExpression',
      'ArrowFunctionExpression',
    ].includes(fn?.type)
  ) {
    throw new Error('expected a static Next config or rewrites function');
  }
  if (fn.body.type !== 'BlockStatement') return [{ node: fn.body, bindings }];
  if (fn.body.body.at(-1)?.type !== 'ReturnStatement') {
    throw new Error('expected a final config or rewrites return');
  }
  const scoped = locals(fn.body.body, bindings);
  return returns(fn.body).map((node) => ({ node, bindings: scoped }));
}

function property(object, name) {
  if (object?.type !== 'ObjectExpression') {
    throw new Error('expected an object containing ' + name);
  }
  for (const entry of [...object.properties].reverse()) {
    if (entry.type === 'SpreadElement' || entry.computed) {
      throw new Error(
        'cannot resolve a computed or spread property for ' + name
      );
    }
    if (key(entry.key) === name) {
      return entry.type === 'ObjectMethod' ? entry : entry.value;
    }
  }
}

function sourceString(expr, bindings, depth = 0) {
  const value = resolve(expr, bindings);
  if (value?.type === 'StringLiteral') return value.value;
  if (value?.type !== 'TemplateLiteral' || depth >= 32) {
    throw new Error('unknown fallback source expression');
  }
  return value.quasis
    .map((part, index) => {
      const next = value.expressions[index];
      return (
        part.value.cooked +
        (next ? sourceString(next, bindings, depth + 1) : '')
      );
    })
    .join('');
}

function unwrapNextConfig(expr, bindings, helpers, depth = 0) {
  const node = resolve(expr, bindings);
  if (node?.type === 'ObjectExpression') return [{ node, bindings }];
  if (depth >= 16) throw new Error('too many Next config wrappers');
  if (node?.type === 'CallExpression') {
    const callee = resolve(node.callee, bindings);
    // The shared helper passes through its options' rewrites. The Intl plugin
    // preserves config rewrites as it adds localization settings.
    if (callee.type === 'Identifier' && helpers.config.has(callee.name)) {
      if (!node.arguments.length) return [];
    } else if (
      !(
        callee.type === 'CallExpression' && helpers.intl.has(callee.callee.name)
      )
    ) {
      throw new Error('unknown Next config wrapper');
    }
    return unwrapNextConfig(node.arguments[0], bindings, helpers, depth + 1);
  }
  return results(node, bindings).flatMap((result) =>
    unwrapNextConfig(result.node, result.bindings, helpers, depth + 1)
  );
}

function fallbackSources({ node, bindings }) {
  // A flat rewrites array runs before the fallback stage.
  if (node?.type === 'ArrayExpression') return [];
  const value = property(node, 'fallback');
  if (!value) return [];
  const fallback = resolve(value, bindings);
  if (fallback?.type !== 'ArrayExpression')
    throw new Error('unknown fallback array');
  return fallback.elements.map((entry) =>
    sourceString(property(resolve(entry, bindings), 'source'), bindings)
  );
}

function nextRewrites(nextConfig) {
  const { body } = program(nextConfig);
  const bindings = locals(body);
  const helpers = {
    config: new Set(),
    intl: new Set(),
    webV1: new Set(),
    webOrigin: new Set(),
    workspaceApi: new Set(),
  };
  for (const declaration of body) {
    if (declaration.type !== 'ImportDeclaration') continue;
    for (const specifier of declaration.specifiers) {
      if (
        declaration.source.value === '@tuturuuu/utils/next-config' &&
        key(specifier.imported) === 'createTuturuuuNextConfig'
      ) {
        helpers.config.add(specifier.local.name);
      } else if (
        declaration.source.value === '@tuturuuu/utils/next-config' &&
        key(specifier.imported) === 'createTuturuuuWebApiV1Rewrites'
      ) {
        helpers.webV1.add(specifier.local.name);
      } else if (
        declaration.source.value === '@tuturuuu/utils/next-config' &&
        key(specifier.imported) === 'createTuturuuuWebWorkspaceApiRewrites'
      ) {
        helpers.workspaceApi.add(specifier.local.name);
      } else if (
        declaration.source.value === '@tuturuuu/utils/next-config' &&
        key(specifier.imported) === 'resolveTuturuuuWebAppUrl'
      ) {
        helpers.webOrigin.add(specifier.local.name);
      } else if (
        declaration.source.value === 'next-intl/plugin' &&
        specifier.type === 'ImportDefaultSpecifier'
      ) {
        helpers.intl.add(specifier.local.name);
      }
    }
  }
  const esm = body.find((node) => node.type === 'ExportDefaultDeclaration');
  const cjs = body.find(
    ({ expression }) =>
      expression?.type === 'AssignmentExpression' &&
      expression.operator === '=' &&
      expression.left.type === 'MemberExpression' &&
      !expression.left.computed &&
      expression.left.object.name === 'module' &&
      expression.left.property.name === 'exports'
  );
  if (!esm && !cjs) throw new Error('missing Next config export');
  const configs = unwrapNextConfig(
    esm?.declaration ?? cjs.expression.right,
    bindings,
    helpers
  );
  return configs.flatMap(({ node, bindings }) => {
    const rewrites = property(node, 'rewrites');
    if (!rewrites) return [];
    return results(resolve(rewrites, bindings), bindings).map((result) => ({
      node: resolve(result.node, result.bindings),
      bindings: result.bindings,
      helpers,
    }));
  });
}

function hasApiFallback(nextConfig, probes = []) {
  return nextRewrites(nextConfig)
    .flatMap(fallbackSources)
    .some(
      (source) => rewriteMatches(source, [API_FALLBACK_SHAPE, ...probes]).length
    );
}

function isWebOrigin(node, bindings, helpers) {
  const value = resolve(node, bindings);
  return (
    (value?.type === 'CallExpression' &&
      helpers.webOrigin.has(value.callee.name)) ||
    (value?.type === 'StringLiteral' &&
      /^https:\/\/tuturuuu\.com\/?$/.test(value.value))
  );
}

function literalRewriteCovers(entry, bindings, helpers, probe) {
  if (property(entry, 'has') || property(entry, 'missing')) return false;
  const source = resolve(property(entry, 'source'), bindings);
  const dest = resolve(property(entry, 'destination'), bindings);
  if (
    source?.type !== 'StringLiteral' ||
    !rewriteMatches(source.value, [probe]).length
  )
    return false;
  if (dest?.type === 'StringLiteral') {
    const origin = 'https://tuturuuu.com';
    return (
      dest.value.startsWith(origin + '/') &&
      sameRewritePath(source.value, dest.value.slice(origin.length))
    );
  }
  return (
    dest?.type === 'TemplateLiteral' &&
    dest.expressions.length === 1 &&
    dest.quasis[0].value.cooked === '' &&
    sameRewritePath(source.value, dest.quasis[1].value.cooked) &&
    isWebOrigin(dest.expressions[0], bindings, helpers)
  );
}

function rewriteCoversProbe(
  { node, bindings, helpers },
  probe,
  localV1,
  workspacePaths
) {
  if (node.type === 'ArrayExpression') return false;
  const beforeFiles = resolve(property(node, 'beforeFiles'), bindings);
  const entries =
    beforeFiles?.type === 'ArrayExpression'
      ? beforeFiles.elements.map((entry) =>
          entry?.type === 'SpreadElement' ? entry.argument : entry
        )
      : [beforeFiles];
  return entries.some((entry) => {
    const value = resolve(entry, bindings);
    if (value?.type === 'ObjectExpression') {
      return literalRewriteCovers(value, bindings, helpers, probe);
    }
    if (
      value?.type !== 'CallExpression' ||
      !isWebOrigin(value.arguments[0], bindings, helpers)
    )
      return false;
    if (helpers.workspaceApi.has(value.callee.name)) {
      return workspacePaths.some(
        (source) => rewriteMatches(source, [probe]).length
      );
    }
    if (
      !probe.startsWith('/api/v1/') ||
      !helpers.webV1.has(value.callee.name) ||
      localV1.some((source) => rewriteMatches(source, [probe]).length)
    )
      return false;
    const exclusions = resolve(value.arguments[1], bindings);
    if (!exclusions) return localV1.length === 0;
    if (
      exclusions.type !== 'ArrayExpression' ||
      exclusions.elements.length !== localV1.length
    )
      return false;
    const expected = new Set(localV1);
    return exclusions.elements.every(
      (path) => path?.type === 'StringLiteral' && expected.delete(path.value)
    );
  });
}

function beforeFilesProtectsV1(nextConfig, localV1, probes) {
  const rewrites = nextRewrites(nextConfig);
  const relevant = probes.filter((probe) => probe.startsWith('/api/v1/'));
  return (
    rewrites.length > 0 &&
    relevant.length > 0 &&
    relevant.every((probe) =>
      rewrites.every((rewrite) =>
        rewriteCoversProbe(rewrite, probe, localV1, [])
      )
    )
  );
}

function member(node, object, name) {
  return (
    node?.type === 'MemberExpression' &&
    !node.computed &&
    node.object.name === object &&
    node.property.name === name
  );
}

function call(node, name) {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === name
  );
}

function isResponse(node, method) {
  return (
    node?.type === 'CallExpression' &&
    member(node.callee, 'NextResponse', method)
  );
}

function isRewrite(node, bindings, git) {
  const value = resolve(node, bindings);
  if (isResponse(value, 'rewrite')) return true;
  if (!git || !call(value, 'clearSupabaseAuthCookies')) return false;
  return isResponse(resolve(value.arguments[1], bindings), 'rewrite');
}

function isApiBranch(node) {
  const test = node.test;
  return (
    node.type === 'IfStatement' &&
    test?.type === 'CallExpression' &&
    test.callee.type === 'MemberExpression' &&
    !test.callee.computed &&
    key(test.callee.property) === 'startsWith' &&
    test.callee.object.type === 'MemberExpression' &&
    !test.callee.object.computed &&
    key(test.callee.object.property) === 'pathname' &&
    ['/api', '/api/'].includes(key(test.arguments[0]))
  );
}

function isGitEarlyApiResponse(argument, test) {
  // Git keeps build-info and app-session endpoints on its own static routes.
  // Failed session and API throttle checks send terminal responses.
  if (call(test, 'isPublicBuildInfoRequest'))
    return isResponse(argument, 'next');
  if (test?.name === 'isLocalAuthApi') {
    return (
      call(argument, 'clearSupabaseAuthCookies') &&
      isResponse(argument.arguments[1], 'next')
    );
  }
  if (test?.name === 'guardResponse') {
    return (
      call(argument, 'preserveMfaRecoveryCookies') &&
      argument.arguments[1]?.name === 'guardResponse'
    );
  }
  return (
    test?.type === 'LogicalExpression' &&
    test.left.name === 'appSessionRefresh' &&
    call(argument, 'appSessionFailureResponse')
  );
}

function everyApiReturnRewrites(statement, bindings, git, test) {
  switch (statement.type) {
    case 'ReturnStatement':
      return (
        isRewrite(statement.argument, bindings, git) ||
        (git && isGitEarlyApiResponse(statement.argument, test))
      );
    case 'BlockStatement': {
      const scoped = locals(statement.body, bindings);
      return statement.body.every((child) =>
        everyApiReturnRewrites(child, scoped, git, test)
      );
    }
    case 'IfStatement':
      return (
        everyApiReturnRewrites(
          statement.consequent,
          bindings,
          git,
          statement.test
        ) &&
        (!statement.alternate ||
          everyApiReturnRewrites(statement.alternate, bindings, git))
      );
    case 'VariableDeclaration':
    case 'ExpressionStatement':
    case 'ThrowStatement':
      return true;
    default:
      return false;
  }
}

function proxyRewritesApi(proxySource, app) {
  if (!proxySource.includes('/api') || !proxySource.includes('rewrite'))
    return false;
  const git = app === 'apps/git';
  const { body } = program(proxySource);
  const proxy = body
    .map((statement) =>
      statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : git
          ? statement
          : null
    )
    .find(
      (declaration) =>
        declaration?.type === 'FunctionDeclaration' &&
        (['proxy', 'middleware'].includes(declaration.id?.name) ||
          (git && declaration.id?.name === 'handleProxy'))
    );
  const statements = proxy?.body.body ?? [];
  const index = statements.findIndex(isApiBranch);
  if (
    index < 0 ||
    statements
      .slice(0, index)
      .some((node) => node.type !== 'VariableDeclaration')
  )
    return false;
  const branch = statements[index].consequent;
  if (branch.type === 'ReturnStatement')
    return isRewrite(branch.argument, new Map(), git);
  if (branch.type !== 'BlockStatement') return false;
  const last = branch.body.at(-1);
  return (
    last?.type === 'ReturnStatement' &&
    isRewrite(last.argument, locals(branch.body), git) &&
    everyApiReturnRewrites(branch, new Map(), git)
  );
}

module.exports = {
  API_FALLBACK_SHAPE,
  beforeFilesProtectsV1,
  fallbackSources,
  hasApiFallback,
  nextRewrites,
  proxyRewritesApi,
  readWorkspacePaths,
  rewriteCoversProbe,
};
