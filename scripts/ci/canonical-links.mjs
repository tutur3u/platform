// This guard checks literal link destinations, including static template parts.
// It does not follow assignments, array joins, arbitrary identifier aliases,
// imports or transitive re-exports, or URLs embedded inside query parameters.
import {
  browserInput,
  legacy as isLegacy,
  mountIndex,
  normalize,
  workspaceOwner,
} from './canonical-paths.mjs';
import { parse } from '@babel/parser';
import { WORKSPACE_HANDLE_REGEX } from '../../packages/utils/src/workspace-handle-pattern.ts';
import * as registry from '../../packages/utils/src/app-mounts.ts';
import {
  committedMountBases,
  readCommittedConfig,
  resolveActiveMounts,
} from '../active-app-mounts.mjs';

export const active = new Set(
  resolveActiveMounts(committedMountBases(readCommittedConfig()), registry)
);

// Inspect outbound UI links, not API clients, router matchers or app-local paths.
function unwrap(node) {
  while (
    [
      'TSAsExpression',
      'TSSatisfiesExpression',
      'TSNonNullExpression',
      'TSTypeAssertion',
      'ParenthesizedExpression',
    ].includes(node?.type)
  ) {
    node = node.expression;
  }
  return node;
}

const opaque = '__expr__';

function urlConstructor(node) {
  node = unwrap(node);
  const callee = node?.callee;
  return (
    node?.type === 'NewExpression' &&
    (callee.name === 'URL' ||
      (callee.property?.name === 'URL' &&
        ['globalThis', 'window'].includes(callee.object?.name)))
  );
}

const mounts = mountIndex();
function completeMount(parts) {
  const width =
    mounts.has(parts.slice(0, 2).join('/')) && parts.length > 1 ? 2 : 1;
  const workspace = parts[width];
  return (
    active.has(mounts.get(parts.slice(0, width).join('/'))) &&
    !!parts[width + 1] &&
    !(
      workspaceOwner(parts.slice(width)) ||
      (parts[0] === 'finance' && workspace === 'transactions')
    ) &&
    (workspace === opaque || WORKSPACE_HANDLE_REGEX.test(workspace))
  );
}

// An opaque prefix may include the origin, locale or workspace, with or
// without its trailing slash. Keep the original escapes for URL parsing.
function prefixedPaths(suffix) {
  if (/^:\//.test(suffix)) return ['//' + suffix.replace(/^:\/+/, '')];
  const variants = suffix.startsWith('//') ? [suffix] : [];
  const path =
    '/' +
    suffix
      .normalize('NFKC')
      .replaceAll('\\', '/')
      .replace(/^(?:\/|%(?:25)*(?:2f|5c))+/i, '');
  const pathname = path.split(/[?#]/, 1)[0];
  const normalized = normalize(pathname);
  // A bad escape in a leaf must not hide a recognizable route prefix.
  const preview =
    normalized ??
    pathname
      .split('/')
      .map((part) => normalize(part) ?? part)
      .join('/');
  const parts = preview
    .replaceAll(opaque, '/' + opaque + '/')
    .split('/')
    .filter(Boolean);
  const route = ['en', 'vi'].includes(parts[0]) ? parts.slice(1) : parts;
  // A percent sign in formatted output is only a URL error if there is
  // independent evidence of a route. Explicit URL literals are checked directly.
  if (
    normalized === null &&
    !workspaceOwner(route) &&
    !workspaceOwner(route.slice(1)) &&
    route[0] !== 'api'
  )
    return variants;
  variants.push(path);
  // Prefer a complete mounted path to an ambiguous workspace reading.
  const canonical = completeMount(parts);
  if (!canonical && workspaceOwner(parts)) variants.push('/' + opaque + path);
  return variants;
}

function destinations(value) {
  if (!value.includes(opaque)) return [value];
  const path = browserInput(value);
  const prefix = /^(?:__expr__)+/.exec(path);
  const variants = prefix
    ? prefixedPaths(path.slice(prefix[0].length))
    : [path];
  return variants.flatMap((value) => {
    const candidate = value.replaceAll(opaque, (_, offset, source) => {
      const before = source[offset - 1];
      const after = source[offset + opaque.length];
      const left = before === '/' ? '' : '/';
      const right = !after || '/?#'.includes(after) ? '' : '/';
      return left + opaque + right;
    });

    const parts = candidate.split('/');
    // An origin or locale can also precede a dynamic workspace. Retain
    // the workspace even when the number of leading expressions is unknown.
    const first = parts.findIndex((part) => part === opaque);
    if (first < 0) return [candidate];
    let end = first;
    while (parts[end] === opaque || parts[end] === '') end++;
    return [
      candidate,
      [...parts.slice(0, first), opaque, ...parts.slice(end)].join('/'),
    ];
  });
}

function pattern(node) {
  node = unwrap(node);
  if (!node) return opaque;
  if (node.type === 'StringLiteral') return node.value;
  const raw =
    node.type === 'TaggedTemplateExpression' &&
    node.tag.object?.name === 'String' &&
    !node.tag.computed &&
    node.tag.property?.name === 'raw';
  if (raw) node = node.quasi;
  if (node.type === 'TemplateLiteral')
    return node.quasis
      .map(
        (part, i) =>
          (raw ? part.value.raw : part.value.cooked) +
          (i < node.expressions.length ? pattern(node.expressions[i]) : '')
      )
      .join('');
  if (
    node.type === 'MemberExpression' &&
    node.property.name === 'href' &&
    urlConstructor(node.object)
  )
    return pattern(node.object);
  if (
    node.type === 'CallExpression' &&
    node.callee.property?.name === 'toString' &&
    urlConstructor(node.callee.object)
  )
    return pattern(node.callee.object);
  if (urlConstructor(node)) {
    const [path, base] = node.arguments.map(pattern);
    try {
      return new URL(path, base).href;
    } catch {
      return path ?? opaque;
    }
  }
  if (
    ['CallExpression', 'OptionalCallExpression'].includes(node.type) &&
    (node.callee.computed
      ? node.callee.property?.value
      : node.callee.property?.name) === 'concat'
  )
    return pattern(node.callee.object) + node.arguments.map(pattern).join('');
  if (node.type === 'BinaryExpression' && node.operator === '+')
    return pattern(node.left) + pattern(node.right);
  return opaque;
}

function forbidden(node) {
  node = unwrap(node);
  if (!node) return false;
  if (node.type === 'ConditionalExpression')
    return forbidden(node.consequent) || forbidden(node.alternate);
  if (node.type === 'LogicalExpression')
    return forbidden(node.left) || forbidden(node.right);
  return destinations(pattern(node)).some((value) => isLegacy(value, active));
}

export function check(source, file) {
  const issues = [];
  const ast = parse(source, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  // Only exempt exact transport origins returned by the origin resolvers.
  // UI paths in those functions and other exports still undergo the check.
  const transports = {
    'packages/sdk/src/cli/mail-admin.ts': [
      'mailOriginFor',
      'https://mail.tuturuuu.com',
    ],
    'packages/sdk/src/platform-devbox-fleet.ts': [
      'getInfrastructureOrigin',
      'https://infrastructure.tuturuuu.com',
    ],
    'packages/sdk/src/platform-qa-meet.ts': [
      'resolveMeetOrigin',
      'https://meet.tuturuuu.com',
    ],
    'apps/web/src/lib/tasks-app-url-client.ts': [
      'getTasksAppOriginClient',
      'https://tasks.tuturuuu.com',
    ],
  };
  const transport = transports[file];
  function transportConstant(node) {
    if (
      node.type !== 'VariableDeclarator' ||
      node.init?.type !== 'StringLiteral'
    )
      return false;
    const match = /^DEFAULT_(TASKS|CALENDAR|FINANCE)_BASE_URL$/.exec(
      node.id.name
    );
    if (
      !match ||
      node.init.value !== 'https://' + match[1].toLowerCase() + '.tuturuuu.com'
    )
      return false;
    return (
      file === 'packages/sdk/src/platform.ts' ||
      (file === 'packages/sdk/src/cli/config.ts' && match[1] === 'TASKS')
    );
  }
  function displayTransport(owner, argument) {
    return (
      file === 'packages/sdk/src/cli/upskii/workspaces-settings-command.ts' &&
      owner === 'resolveSettingsPath' &&
      argument.type === 'TemplateLiteral' &&
      argument.expressions.length === 1 &&
      argument.expressions[0].type === 'Identifier' &&
      argument.expressions[0].name === 'apiBase' &&
      argument.quasis[0].value.raw === '' &&
      argument.quasis[1].value.raw === '/admin/display-preferences'
    );
  }
  function visit(node, owner) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ArrowFunctionExpression' && forbidden(node.body))
      issues.push(node.loc.start.line);
    if (
      node.type === 'ExportSpecifier' &&
      /^DEFAULT_(TASKS|CALENDAR|FINANCE)_BASE_URL$/.test(node.local?.name) &&
      /(?:url|href)$/i.test(node.exported.name ?? node.exported.value)
    )
      issues.push(node.loc.start.line);
    if (
      [
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod',
      ].includes(node.type)
    )
      owner = undefined;
    if (node.type === 'FunctionDeclaration') owner = node.id?.name;
    if (
      (node.type === 'JSXAttribute' && node.name.name === 'href') ||
      (node.type === 'ObjectProperty' &&
        /(?:href|url)$/i.test(node.key.name ?? node.key.value)) ||
      (node.type === 'VariableDeclarator' &&
        /(?:Url|Href)$/i.test(node.id.name))
    ) {
      const value = node.init ?? node.value?.expression ?? node.value;
      // This exact external link is the public documentation site.
      const publicDocs =
        file === 'apps/web/src/app/[locale]/shared/navigation-config.tsx' &&
        node.type === 'ObjectProperty' &&
        node.key.name === 'href' &&
        value?.type === 'StringLiteral' &&
        value.value === 'https://docs.tuturuuu.com';
      if (value && !publicDocs && !transportConstant(node) && forbidden(value))
        issues.push(node.loc.start.line);
    }
    if (
      node.type === 'ReturnStatement' &&
      node.argument &&
      !(
        transport &&
        owner === transport[0] &&
        node.argument.type === 'StringLiteral' &&
        node.argument.value === transport[1]
      ) &&
      !displayTransport(owner, node.argument) &&
      forbidden(node.argument)
    )
      issues.push(node.loc.start.line);
    if (
      node.type === 'CallExpression' &&
      ['redirect', 'push', 'replace', 'assign'].includes(
        node.callee.name ?? node.callee.property?.name
      ) &&
      node.arguments.length &&
      forbidden(node.arguments[0])
    )
      issues.push(node.loc.start.line);
    for (const child of Object.values(node)) visit(child, owner);
  }
  visit(ast.program);
  return issues;
}
