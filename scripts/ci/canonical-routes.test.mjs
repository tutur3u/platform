import { parse } from '@babel/parser';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as registry from '../../packages/utils/src/app-mounts.ts';
import {
  committedMountBases,
  readCommittedConfig,
  resolveActiveMounts,
} from '../active-app-mounts.mjs';
import { webFallbacks } from '../web-route-fallbacks.ts';

const active = new Set(
  resolveActiveMounts(committedMountBases(readCommittedConfig()), registry)
);
const byPath = new Map(
  Object.entries(registry.ONE_ORIGIN_APP_BASE_PATHS).map(([app, base]) => [
    base.slice(1),
    app,
  ])
);
byPath.set('documents', 'docs-app');
const root = new URL('../../apps/web/src/app/', import.meta.url);
const dashboard = '[locale]/(dashboard)/[wsId]/';

function owner(file) {
  const parts = file
    .split('/')
    .filter((part) => !part.startsWith('(') && !part.startsWith('@'));
  const index = parts.indexOf('[wsId]');
  if (
    index < 0 ||
    parts[0] === 'api' ||
    !/^(page|layout)\.[jt]sx?$/.test(parts.at(-1))
  )
    return;
  const section = parts[index + 1];
  return byPath.get(section === 'office' ? parts[index + 2] : section);
}

function validateDeadline(value, reference) {
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
  const date = new Date(value);
  assert.equal(date.toISOString().slice(0, 10), value);
  const days = (date.getTime() - Date.parse(reference)) / 86400000;
  assert.ok(
    days > 0 && days <= 120,
    'Fallback removal must be within 120 days'
  );
}

function violations(files, mounts, records) {
  const allowed = new Map(
    records.map(({ route, app }) => [dashboard + route, app])
  );
  return files.filter((file) => {
    const app = owner(file);
    if (!app || !mounts.has(app) || allowed.get(file) === app) return false;
    if (
      file === dashboard + 'calendar/page.tsx' ||
      file === dashboard + 'tasks/[[...slug]]/page.tsx'
    ) {
      const source = readFileSync(new URL(file, root), 'utf8');
      const ast = parse(source, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
      });
      const page = ast.program.body.find(
        (node) => node.type === 'ExportDefaultDeclaration'
      )?.declaration;
      const last = page?.body?.body?.at(-1)?.expression;
      return (
        last?.type !== 'CallExpression' ||
        last.callee.name !== 'redirect' ||
        /"type":"JSX|createElement/.test(JSON.stringify(ast))
      );
    }
    return true;
  });
}

test('mounted workspace pages have one UI owner', () => {
  const files = readdirSync(root, { recursive: true });
  assert.deepEqual(violations(files, active, webFallbacks), []);
  assert.equal(
    new Set(webFallbacks.map((record) => record.route)).size,
    webFallbacks.length
  );
  for (const record of webFallbacks) {
    const file = dashboard + record.route;
    assert.ok(files.includes(file), file);
    assert.equal(owner(file), record.app);
    assert.ok(active.has(record.app));
    validateDeadline(record.removeAfter, '2026-12-20');
  }
});

test('a grouped duplicate fails while inactive apps and APIs stay available', () => {
  const duplicate = dashboard + '(new)/documents/extra/page.tsx';
  const files = [
    duplicate,
    dashboard + 'wiki/page.tsx',
    'api/v1/workspaces/[wsId]/wiki/route.ts',
  ];
  assert.deepEqual(violations(files, new Set(['docs-app']), webFallbacks), [
    duplicate,
  ]);
  assert.deepEqual(violations(files, new Set(['wiki']), webFallbacks), [
    files[1],
  ]);
});

test('missing, impossible and distant removal dates fail', () => {
  for (const value of [
    undefined,
    'bad',
    '2027-02-30',
    '2027-08-01',
    '2026-01-01',
  ]) {
    assert.throws(() => validateDeadline(value, '2026-12-20'));
  }
});
