// Filesystem reads don't appear in Vitest's import graph. Resolve the path
// expressions used in tests without executing the test or importing its helpers.
const path = require('node:path').posix;
const { workspaceOf } = require('./plan-paths.js');

const MANIFEST = /(?:^|\/)(?:turbo|package)\.json$/;
const READ =
  /^(?:read(?:FileSync|File|Json|RepoFile|Source)?|existsSync|createRequire)$/;

function callee(node) {
  return node.callee?.name ?? node.callee?.property?.name;
}

function readsManifest(source, file, targets) {
  if (!targets.some((target) => source.includes(path.basename(target))))
    return false;
  const { parse } = require('@babel/parser');
  const tree = parse(source, {
    sourceType: 'unambiguous',
    sourceFilename: file,
    plugins: ['typescript', 'jsx'],
    allowReturnOutsideFunction: true,
  });
  const dir = path.dirname(file);
  const cwd = workspaceOf(file) ?? '.';
  // repoRoot is also imported from shared test helpers.
  const bindings = new Map([
    ['__dirname', dir],
    ['__filename', file],
    ['repoRoot', '.'],
    ['REPO_ROOT', '.'],
    ['ROOT', '.'],
    ['root', '.'],
  ]);
  const wanted = new Set(targets);
  for (const target of targets) {
    const workspace = workspaceOf(target);
    if (!workspace) continue;
    const name = path.basename(target);
    wanted.add(`${workspace.split('/')[0]}/*/${name}`);
    wanted.add(`*/*/${name}`);
  }

  // A wildcard is exactly one directory segment in a workspace scan. An
  // unknown base (e.g. a temporary directory) never means the repo root.
  function value(node, scope) {
    if (!node) return;
    if (node.type === 'StringLiteral') return node.value;
    if (node.type === 'Identifier') return scope.get(node.name);
    if (node.type === 'TemplateLiteral') {
      return node.quasis
        .map(
          (part, i) =>
            (i ? (value(node.expressions[i - 1], scope) ?? '*') : '') +
            part.value.cooked
        )
        .join('');
    }
    if (
      node.type === 'MemberExpression' &&
      node.object.type === 'MetaProperty'
    ) {
      if (node.property.name === 'dirname') return dir;
      if (node.property.name === 'url') return file;
    }
    const args = node.arguments;
    if (!args) return;
    switch (callee(node)) {
      case 'cwd':
        return cwd;
      case 'repoRoot':
        return '.';
      case 'fileURLToPath':
        return value(args[0], scope);
      case 'dirname': {
        const input = value(args[0], scope);
        if (input) return path.dirname(input);
        break;
      }
      case 'URL': {
        const relative = value(args[0], scope);
        const base = value(args[1], scope);
        if (base && relative) return path.join(path.dirname(base), relative);
        break;
      }
      case 'join':
      case 'resolve': {
        const parts = args.map((arg) => value(arg, scope) ?? '*');
        if (parts[0] === '*') return;
        if (
          args[0]?.type === 'StringLiteral' &&
          (parts[0].startsWith('.') || MANIFEST.test(parts[0]))
        )
          parts.unshift(cwd);
        return path.join(...parts);
      }
    }
  }

  function visit(node, scope) {
    if (!node?.type) return false;
    if (node.type === 'BlockStatement') scope = new Map(scope);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      // UI tests choose between running in the root and in their workspace.
      // Keep the repository anchor when it is computed conditionally.
      if (
        !(
          node.id.name === 'repoRoot' &&
          node.init?.type === 'ConditionalExpression'
        )
      )
        scope.set(node.id.name, value(node.init, scope));
    }
    // turbo-cache-config iterates repository-relative workspace paths.
    if (
      node.type === 'ForOfStatement' &&
      callee(node.right) === 'listWorkspaceDirs'
    ) {
      const name = node.left.declarations?.[0]?.id.name;
      if (name) {
        scope = new Map(scope);
        scope.set(name, '*/*');
        return visit(node.body, scope);
      }
    }
    const call = callee(node);
    if (
      node.type === 'ImportDeclaration' ||
      call === 'require' ||
      node.callee?.type === 'Import'
    ) {
      const specifier = value(node.source ?? node.arguments[0], scope);
      if (specifier?.startsWith('.') && wanted.has(path.join(dir, specifier)))
        return true;
    }
    // A fixture destination is not an input. Its contents can still read
    // a real manifest (for example when copying an existing package).
    if (/^(?:write|writeFile|writeFileSync|writeJson)$/.test(call))
      return node.arguments.slice(1).some((arg) => visit(arg, scope));
    if (READ.test(call)) {
      const arg = node.arguments[0];
      const target = value(arg, scope);
      if (target && MANIFEST.test(target)) {
        // A bare read from a test runs relative to its runner's cwd. Some
        // helpers explicitly take repo-relative paths.
        if (arg.type === 'StringLiteral' || arg.type === 'TemplateLiteral') {
          if (wanted.has(path.join(cwd, target))) return true;
          if (/^(apps|packages)\//.test(target) && wanted.has(target))
            return true;
        } else if (wanted.has(target)) return true;
      }
    }
    if (
      ['join', 'resolve', 'URL'].includes(call) &&
      wanted.has(value(node, scope))
    )
      return true;
    return Object.values(node).some((child) =>
      Array.isArray(child)
        ? child.some((item) => visit(item, scope))
        : child?.type && visit(child, scope)
    );
  }
  return visit(tree.program, bindings);
}

module.exports = { MANIFEST, readsManifest };
