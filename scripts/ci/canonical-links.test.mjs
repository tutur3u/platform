import { legacy as isLegacy } from './canonical-paths.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from '@babel/parser';
import * as registry from '../../packages/utils/src/app-mounts.ts';
import {
  committedMountBases,
  readCommittedConfig,
  resolveActiveMounts,
} from '../active-app-mounts.mjs';

const root = new URL('../../', import.meta.url);
const active = new Set(
  resolveActiveMounts(committedMountBases(readCommittedConfig()), registry)
);
const deadline = 'apps/web/src/app/api/cron/tasks/deadline-reminders/route.ts';
const devbox = 'packages/sdk/src/cli/devbox-setup-service.ts';

// Inspect outbound UI links, not API clients, router matchers or app-local paths.
function pattern(node) {
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral')
    return node.quasis.map((part) => part.value.cooked).join('$');
  if (node.type === 'BinaryExpression' && node.operator === '+')
    return pattern(node.left) + pattern(node.right);
  return '$';
}

function forbidden(node) {
  if (!node) return false;
  if (node.type === 'ConditionalExpression')
    return forbidden(node.consequent) || forbidden(node.alternate);
  if (node.type === 'LogicalExpression')
    return forbidden(node.left) || forbidden(node.right);
  return isLegacy(pattern(node), active);
}

function check(source, file) {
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
  function visit(node, owner) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'ArrowFunctionExpression' && forbidden(node.body))
      issues.push(node.loc.start.line);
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

test('outbound links use the canonical workspace builder', () => {
  const files = [deadline, devbox];
  for (const dir of [
    'packages/transactional/emails',
    'apps/web/src/lib/notifications',
    'packages/sdk/src',
    'packages/ui/src/lib',
  ]) {
    for (const file of readdirSync(new URL(dir + '/', root), {
      recursive: true,
    })) {
      if (/\.[jt]sx?$/.test(file) && !/\.test\./.test(file))
        files.push(dir + '/' + file);
    }
  }
  for (const file of readdirSync(new URL('apps/web/src/', root), {
    recursive: true,
  })) {
    if (
      /(?:navigation|sidebar|app-url|link-builder)[^/]*\.tsx?$/.test(file) &&
      !/\.test\./.test(file)
    )
      files.push('apps/web/src/' + file);
  }
  const issues = [];
  for (const file of new Set(files)) {
    const source = readFileSync(new URL(file, root), 'utf8');
    if (file === deadline || file === devbox)
      assert.match(source, /\bworkspaceAppUrl\s*\(/, file);
    for (const line of check(source, file)) issues.push(file + ':' + line);
  }
  assert.deepEqual(issues, []);
});

test('workspace-first mail links and legacy dashboard hosts fail', () => {
  assert.deepEqual(
    check('const taskUrl = `${base}/${ws}/boards/${board}?task=${id}`;'),
    [1]
  );
  assert.deepEqual(
    check('const link = <a href={"/" + ws + "/documents"} />;'),
    [1]
  );
  assert.deepEqual(
    check(
      'function dashboard(){ return "https://infrastructure.tuturuuu.com/root/devboxes"; }'
    ),
    [1]
  );
  assert.deepEqual(check('const link = <a href="/wiki/s#example" />;'), []);
  assert.deepEqual(
    check(
      'function mailOriginFor(){return "https://mail.tuturuuu.com"}\nconst link=<a href="https://mail.tuturuuu.com/acme"/>;',
      'packages/sdk/src/cli/mail-admin.ts'
    ),
    [2]
  );
  assert.deepEqual(
    check(
      'function mailOriginFor(){return "https://mail.tuturuuu.com/acme"}',
      'packages/sdk/src/cli/mail-admin.ts'
    ),
    [1]
  );
  assert.deepEqual(check('const href = { href: "/api/v1/tasks" };'), []);
});

test('canonical helper retains the registered base and encoded destination', () => {
  for (const app of active) {
    const url = registry.workspaceAppUrl({
      app,
      activeMounts: active,
      workspace: 'team',
      locale: 'vi',
      segments: ['a/b'],
    });
    assert.equal(
      url,
      'https://tuturuuu.com' + registry.getAppBasePath(app) + '/team/a%2Fb'
    );
  }
});

for (const source of [
  'export const taskUrl = "/team/boards/123";',
  'export const taskUrl = "/team/%62oards/123";',
  'export const docsHref = "https://tuturuuu.com/team/%64ocuments/doc-1";',
  'export const taskUrl = "https://tuturuuu.com/team/boards%2F123";',
  'export const taskUrl = "/%65n/team/boards/123";',
  'export const dashboardUrl = "//infrastructure.tuturuuu.com/root/devboxes";',
  'export const tasksUrl = "//tasks.tuturuuu.com/team/boards/1";',
  'export const taskUrl = "//tuturuuu.com/team/boards/1";',
  'export const tasksUrl = "http://tasks.tuturuuu.com/team/boards/1";',
  'export const devboxUrl = "https://infrastructure.tuturuuu.com\\\\root\\\\devboxes";',
  'export const taskUrl = "https://tuturuuu.com/team\\\\boards\\\\1";',
  'export const taskUrl = "/team/boards\\\\1";',
  'export const tasksUrl = "/\\\\tasks.tuturuuu.com/team";',
  'export const devboxUrl = "https://Infrastructure.tuturuuu.com/root/devboxes";',
  'export const taskUrl = "https://TUTURUUU.com/team/boards/1";',
  'export const taskUrl = "/EN/team/boards/1";',
  'export const taskUrl = "/team/Boards/1";',
  'export const slideUrl = "/team/office/Slides/new";',
  'export const taskUrl = "https://tuturuuu.com/" + "/team/boards/1";',
  'export const taskUrl = "https://tuturuuu.com/tasks/";',
  'export const taskUrl = "https://tuturuuu.com/en/tasks/team/boards/1";',
  'export const taskUrl = "https://tuturuuu.com/tasks//team/boards/1";',
  'export const docsUrl = "https://docs.tuturuuu.com/team/doc-1";',
  'export const adminUrl = "https://admin.tuturuuu.com/root/devboxes";',
  'export const adminUrl = "/team/admin/devboxes";',
  'export const docsUrl = "/team/docs/doc-1";',
  'export const getDashboard = () => "https://infrastructure.tuturuuu.com/root/devboxes";',
  'export const url = "/team/boards/1";',
  'export const obj = { href: process.env.X ? "/team/boards/1" : "/" };',
  'export const obj = { "task_url": "/team/boards/1" };',
  'export const tasksUrl = "https://tasks.tuturuuu.com?task=1";',
]) {
  test('reject legacy link in ' + source, () => {
    assert.deepEqual(check(source), [1]);
  });
}

test('canonical links and external paths stay allowed', () => {
  for (const url of [
    '/tasks/team/boards/1',
    '/api/v1/tasks',
    'https://example.org/team/boards',
    '/wiki/s#example',
  ]) {
    assert.deepEqual(check('const url = ' + JSON.stringify(url)), []);
  }
});

test('public documentation and transport exceptions are exact', () => {
  const config = 'apps/web/src/app/[locale]/shared/navigation-config.tsx';
  assert.deepEqual(
    check('const link = {href:"https://docs.tuturuuu.com"}', config),
    []
  );
  assert.deepEqual(
    check('const link = {href:"https://docs.tuturuuu.com/team/doc"}', config),
    [1]
  );
  const sdk = 'packages/sdk/src/platform.ts';
  assert.deepEqual(
    check('const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com"', sdk),
    []
  );
  assert.deepEqual(
    check(
      'const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com/team"',
      sdk
    ),
    [1]
  );
});
