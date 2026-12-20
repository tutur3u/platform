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

function legacy(value) {
  const host = /^https:\/\/([a-z-]+)\.tuturuuu\.com(?:\/|$)/.exec(value)?.[1];
  if (host && active.has(host === 'infrastructure' ? 'infra' : host))
    return true;
  const path = value.replace(
    /^(?:https:\/\/tuturuuu\.com|\$)?\/(?:en\/|vi\/)?/,
    ''
  );
  if (path === value) return false;
  const [workspace, section, child] = path.split(/[/?#]/);
  if (
    !workspace ||
    workspace === 'api' ||
    registry.resolveMountedAppFromUrl(
      'https://tuturuuu.com/' + workspace,
      active
    )
  )
    return false;
  const key =
    section === 'boards'
      ? 'tasks'
      : section === 'documents'
        ? 'docs-app'
        : section === 'office'
          ? child
          : section;
  return active.has(key);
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
  function visit(node, owner) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'FunctionDeclaration') owner = node.id?.name;
    if (
      (node.type === 'JSXAttribute' && node.name.name === 'href') ||
      (node.type === 'ObjectProperty' &&
        /^(?:href|actionUrl|task_url)$/.test(node.key.name)) ||
      (node.type === 'VariableDeclarator' && /(?:Url|Href)$/.test(node.id.name))
    ) {
      const value = node.init ?? node.value?.expression ?? node.value;
      if (value && legacy(pattern(value))) issues.push(node.loc.start.line);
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
      legacy(pattern(node.argument))
    )
      issues.push(node.loc.start.line);
    if (
      node.type === 'CallExpression' &&
      ['redirect', 'push', 'replace', 'assign'].includes(
        node.callee.name ?? node.callee.property?.name
      ) &&
      node.arguments.length &&
      legacy(pattern(node.arguments[0]))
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
    if (
      !source.includes('tuturuuu.com') &&
      ![...active, 'boards', 'documents', 'office'].some((key) =>
        source.includes('/' + key)
      )
    )
      continue;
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
